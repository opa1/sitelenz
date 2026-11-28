#!/usr/bin/env node
/**
 * One-off testnet probe: send ONE RegisterData from Account A through
 * ConcordiumClientAdapter (the code path the app will use for anchoring, P4),
 * wait for finalization, and read it back by hash.
 *
 * It SPENDS TEST CCD from Account A, but only when run with --send. Without the
 * flag it runs the preflight checks and stops. It never retries a send, and it
 * never prints keys.
 *
 * Usage (from the repo root, after `npx nest build`):
 *   node --env-file=.env scripts/registerdata-probe.cjs          # preflight only
 *   node --env-file=.env scripts/registerdata-probe.cjs --send   # sends once
 */
'use strict';

const path = require('node:path');

const TESTNET_GENESIS_PREFIX = '4221332d34e1694168c2a0c0b3fd0f27';
const FINALIZATION_TIMEOUT_MS = 120_000;
const send = process.argv.includes('--send');

/** Removes key material from any text before it is printed. */
function redact(text) {
  let out = String(text);
  for (const name of ['CONCORDIUM_SITELENZ_KEY', 'CONCORDIUM_SPONSOR_KEY']) {
    const key = process.env[name];
    if (key) out = out.split(key).join('[redacted]');
  }
  return out;
}

function dist(relative) {
  return require(path.join(__dirname, '..', 'dist', 'src', relative));
}

/** How the bytes the node returns relate to the bytes we sent. */
function describeEncoding(returnedHex, sent) {
  if (typeof returnedHex !== 'string') return 'no dataRegistered.data returned';
  const returned = returnedHex.toLowerCase();
  const raw = sent.toString('hex');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(sent.length);
  if (returned === raw) return 'RAW hex of the sent bytes (no length prefix)';
  if (returned === length.toString('hex') + raw) {
    return `LENGTH-PREFIXED: 2-byte big-endian length (0x${length.toString('hex')}) + sent bytes`;
  }
  return 'OTHER: matches neither raw nor 2-byte length-prefixed hex';
}

async function main() {
  require('reflect-metadata');
  const { ConfigService } = require('@nestjs/config');
  // Loading these runs the app's env validation (src/config), which demands the
  // FULL Concordium config when the flag is on. The probe needs only Account A,
  // so the modules load with the flag off, and it is turned on afterwards for
  // THIS process only. .env is not modified.
  process.env.CONCORDIUM_ENABLED = 'false';
  const configuration = dist('config/configuration').default;
  const { AppConfigService } = dist('config/app-config.service');
  const { ConcordiumClientAdapter } = dist(
    'concordium/concordium-client.adapter',
  );
  process.env.CONCORDIUM_ENABLED = 'true';

  const appConfig = new AppConfigService(new ConfigService(configuration()));
  const cfg = appConfig.concordium;
  const adapter = new ConcordiumClientAdapter(appConfig);

  // ---- preflight (read-only) ----------------------------------------------
  if (!/^[1-9A-HJ-NP-Za-km-z]{45,55}$/.test(cfg.sitelenzAccount)) {
    throw new Error('CONCORDIUM_SITELENZ_ACCOUNT is missing or malformed');
  }
  if (!/^[0-9a-fA-F]{64}$/.test(cfg.sitelenzKey)) {
    throw new Error('CONCORDIUM_SITELENZ_KEY is missing or not 64 hex chars');
  }
  const block = await adapter.getLatestFinalizedBlock();
  if (!block.genesisHash.startsWith(TESTNET_GENESIS_PREFIX)) {
    throw new Error(
      `Refusing to continue: node ${cfg.grpcHost} is not Concordium testnet`,
    );
  }

  const sdk = await import('@concordium/web-sdk');
  // The adapter's own gRPC client (private in TypeScript only), used for the
  // reads the adapter does not expose: account info and the raw summary.
  const client = await adapter.client();
  const sender = sdk.AccountAddress.fromBase58(cfg.sitelenzAccount);
  const info = await client.getAccountInfo(sender);
  const message = 'sitelenz-probe-preflight';
  const signature = await sdk.signMessage(
    sender,
    message,
    sdk.buildBasicAccountSigner(cfg.sitelenzKey),
  );
  if (!(await sdk.verifyMessageSignature(message, signature, info))) {
    throw new Error('Refusing to continue: the key does not belong to A');
  }

  const payload = `sitelenz:probe:${new Date().toISOString()}`;
  const sent = Buffer.from(payload, 'utf8');
  const balanceBefore = await adapter.getBalanceMicroCcd(cfg.sitelenzAccount);

  console.log(`node           ${cfg.grpcHost}:${cfg.grpcPort} (testnet)`);
  console.log(`sender (A)     ${cfg.sitelenzAccount}`);
  console.log(`balance before ${balanceBefore} microCCD`);
  console.log(`payload        ${payload} (${sent.length} bytes)`);

  if (!send) {
    console.log('\nPreflight only. Nothing was sent. Re-run with --send.');
    return;
  }

  // ---- send exactly once ---------------------------------------------------
  const startedAt = Date.now();
  const { txHash } = await adapter.submitRegisterData(payload);
  const submittedAt = Date.now();
  // Printed immediately so the hash survives a later failure.
  console.log(`\ntx hash        ${txHash}`);
  console.log(`explorer       ${cfg.explorerBase}/transaction/${txHash}`);

  const finalized = await adapter.waitForFinalization(
    txHash,
    FINALIZATION_TIMEOUT_MS,
  );
  const finalizedAt = Date.now();
  console.log(`submit         ${submittedAt - startedAt} ms`);
  console.log(`finalization   ${finalizedAt - submittedAt} ms after submit`);
  console.log(`total          ${finalizedAt - startedAt} ms`);
  console.log(`block          ${finalized.blockHash}`);

  // ---- read back by hash ---------------------------------------------------
  const viaAdapter = await adapter.getTransaction(txHash);
  const status = await client.getBlockItemStatus(
    sdk.TransactionHash.fromHexString(txHash),
  );
  const summary = status.outcome?.summary;
  const balanceAfter = await adapter.getBalanceMicroCcd(cfg.sitelenzAccount);

  console.log(`\nstatus         ${status.status}`);
  console.log(`type           ${summary?.transactionType}`);
  console.log(`sender         ${summary?.sender}`);
  console.log(`fee (cost)     ${summary?.cost} microCCD`);
  console.log(`energy         ${summary?.energyCost?.value}`);
  console.log(
    `balance after  ${balanceAfter} microCCD (change ${balanceAfter - balanceBefore})`,
  );
  console.log(`\nsent bytes hex      ${sent.toString('hex')}`);
  console.log(`dataRegistered.data ${summary?.dataRegistered?.data}`);
  console.log(
    `encoding            ${describeEncoding(summary?.dataRegistered?.data, sent)}`,
  );
  console.log(
    `adapter.getTransaction returns the same data: ${viaAdapter?.registeredDataHex === summary?.dataRegistered?.data}`,
  );

  if (summary?.transactionType !== 'registerData') {
    throw new Error(
      'The finalized transaction is not a successful RegisterData',
    );
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`probe failed: ${redact(err?.message ?? err)}`);
    process.exit(1);
  });
