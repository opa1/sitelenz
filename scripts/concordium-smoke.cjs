#!/usr/bin/env node
/**
 * Plain-Node smoke check for the Concordium packages (P1).
 *
 * Runs outside Jest on purpose: Jest 30 in CJS mode cannot load the ESM-only
 * @concordium/web-sdk (ledger C34), so this is the only place the real packages
 * are exercised end to end. It is read-only: it never signs, sends or requests
 * funds, and it never prints keys.
 *
 * Usage:
 *   node scripts/concordium-smoke.cjs
 *   node --env-file=.env scripts/concordium-smoke.cjs [C_ADDRESS] [D_ADDRESS]
 *
 * For every account (A and B from env, C and D from the optional arguments) it
 * prints the credential count, the signature thresholds and the CCD balance. It
 * stops, without echoing the value, if a configured key is not 64 hex chars.
 *
 * Optional env (defaults are the public testnet node):
 *   CONCORDIUM_GRPC_HOST           default grpc.testnet.concordium.com
 *   CONCORDIUM_GRPC_PORT           default 20000
 *   CONCORDIUM_GRPC_TLS            default true
 *   CONCORDIUM_SITELENZ_ACCOUNT    Account A address (balance is printed if set)
 *   CONCORDIUM_SPONSOR_ACCOUNT     Account B address (balance is printed if set)
 *   CONCORDIUM_SITELENZ_KEY /      If set with the matching address, the script signs a
 *   CONCORDIUM_SPONSOR_KEY         throwaway message offline and verifies it against the
 *                                  account's on-chain credentials, proving the key belongs
 *                                  to the address. Nothing is sent; keys are never printed.
 */
'use strict';

const failures = [];
const check = (label, ok, detail) => {
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`,
  );
  if (!ok) failures.push(label);
};

/** Credential count and the thresholds a signature must satisfy. */
function printCredentials(info) {
  const credentials = Object.entries(info.accountCredentials);
  console.log(`      credentials          ${credentials.length}`);
  console.log(`      account threshold    ${info.accountThreshold}`);
  for (const [index, versioned] of credentials) {
    const { type, contents } = versioned.value;
    const { keys, threshold } = contents.credentialPublicKeys;
    console.log(
      `      credential ${index}         ${type}, ${Object.keys(keys).length} key(s), signature threshold ${threshold}`,
    );
  }
}

async function main() {
  console.log(`node ${process.version}`);

  // Fail before doing anything else if a key is malformed. Never echo it.
  const badKeys = ['CONCORDIUM_SITELENZ_KEY', 'CONCORDIUM_SPONSOR_KEY'].filter(
    (name) => process.env[name] && !/^[0-9a-fA-F]{64}$/.test(process.env[name]),
  );
  if (badKeys.length > 0) {
    check(
      'key format',
      false,
      `not 64 hex characters: ${badKeys.join(', ')} (value not shown)`,
    );
    return;
  }

  // 1. Packages load under require() in plain Node.
  const x402 = require('@x402/concordium');
  const x402Server = require('@x402/concordium/exact/server');
  const x402Client = require('@x402/concordium/exact/client');
  const x402Facilitator = require('@x402/concordium/exact/facilitator');
  const sdk = require('@concordium/web-sdk');
  const sdkNode = require('@concordium/web-sdk/nodejs');
  const canonicalizeModule = require('canonicalize');
  const canonicalize = canonicalizeModule.default ?? canonicalizeModule;

  check('@x402/concordium', typeof x402.CONCORDIUM_TESTNET_CAIP2 === 'string');
  check(
    '@x402/concordium/exact/server',
    typeof x402Server.ExactConcordiumScheme === 'function',
  );
  check(
    '@x402/concordium/exact/client',
    typeof x402Client.ExactConcordiumScheme === 'function',
  );
  check(
    '@x402/concordium/exact/facilitator',
    typeof x402Facilitator.ExactConcordiumScheme === 'function',
  );
  check(
    '@concordium/web-sdk',
    typeof sdk.AccountAddress?.fromBase58 === 'function' &&
      typeof sdk.Transaction?.registerData === 'function',
  );
  check(
    '@concordium/web-sdk/nodejs',
    typeof sdkNode.ConcordiumGRPCNodeClient === 'function' &&
      typeof sdkNode.credentials?.createSsl === 'function',
  );
  check(
    'canonicalize (.default)',
    typeof canonicalize === 'function' &&
      canonicalize({ b: 1, a: [2, { d: 4, c: 3 }] }) ===
        '{"a":[2,{"c":3,"d":4}],"b":1}',
    'RFC 8785 key ordering',
  );

  // 2. The testnet node answers.
  const host =
    process.env.CONCORDIUM_GRPC_HOST || 'grpc.testnet.concordium.com';
  const port = Number(process.env.CONCORDIUM_GRPC_PORT || 20000);
  const useTls = (process.env.CONCORDIUM_GRPC_TLS ?? 'true') !== 'false';
  const creds = useTls
    ? sdkNode.credentials.createSsl()
    : sdkNode.credentials.createInsecure();
  const client = new sdkNode.ConcordiumGRPCNodeClient(host, port, creds);

  try {
    const status = await client.getConsensusStatus();
    const genesis = String(status.genesisBlock);
    console.log(`node ${host}:${port} tls=${useTls}`);
    console.log(`  genesis block        ${genesis}`);
    console.log(`  last finalized block ${status.lastFinalizedBlock}`);
    console.log(`  last finalized height ${status.lastFinalizedBlockHeight}`);
    check('testnet node answers getConsensusStatus', true);
    // The CAIP-2 reference is the first 32 hex chars of the genesis block hash.
    const reference = x402.CONCORDIUM_TESTNET_CAIP2.split(':')[1];
    check(
      'node is the network @x402/concordium calls testnet',
      genesis.startsWith(reference),
      `ccd:${reference}`,
    );
  } catch (err) {
    check(
      'testnet node answers getConsensusStatus',
      false,
      String(err.message),
    );
  }

  // 3. Each account, when given. Addresses only, never keys.
  const accounts = [
    [
      'A (SiteLenz)',
      process.env.CONCORDIUM_SITELENZ_ACCOUNT,
      process.env.CONCORDIUM_SITELENZ_KEY,
    ],
    [
      'B (sponsor)',
      process.env.CONCORDIUM_SPONSOR_ACCOUNT,
      process.env.CONCORDIUM_SPONSOR_KEY,
    ],
    ['C (demo buyer)', process.argv[2]],
    ['D (spare)', process.argv[3]],
  ];
  if (accounts[0][1] && accounts[1][1] && accounts[0][1] === accounts[1][1]) {
    check(
      'A and B are different accounts',
      false,
      'feePayer must not equal payTo',
    );
  }
  for (const [label, address, key] of accounts) {
    if (!address) {
      console.log(`SKIP  balance of ${label} - address not set`);
      continue;
    }
    let info;
    try {
      const accountAddress = sdk.AccountAddress.fromBase58(address);
      info = await client.getAccountInfo(accountAddress);
      const micro = info.accountAmount.microCcdAmount;
      const ccd = sdk.CcdAmount.toCcd(info.accountAmount).toString();
      check(`balance of ${label}`, true, `${ccd} CCD (${micro} microCCD)`);
      console.log(`      address              ${address}`);
      printCredentials(info);
    } catch (err) {
      check(`balance of ${label}`, false, String(err.message));
      continue;
    }
    if (!key) {
      console.log(`SKIP  key check for ${label} - key not set`);
      continue;
    }
    try {
      const signer = sdk.buildBasicAccountSigner(key);
      const message = 'sitelenz-smoke-test';
      const signature = await sdk.signMessage(
        sdk.AccountAddress.fromBase58(address),
        message,
        signer,
      );
      const ok = await sdk.verifyMessageSignature(message, signature, info);
      check(`key for ${label} belongs to its address`, ok);
    } catch (err) {
      // err.message from the SDK does not contain the key; print only that.
      check(
        `key for ${label} belongs to its address`,
        false,
        String(err.message),
      );
    }
  }

  client.client?.close?.();
}

main()
  .then(() => {
    if (failures.length > 0) {
      console.error(`\n${failures.length} check(s) failed.`);
      process.exit(1);
    }
    console.log('\nAll checks passed.');
    process.exit(0);
  })
  .catch((err) => {
    console.error(`smoke script crashed: ${err.message}`);
    process.exit(1);
  });
