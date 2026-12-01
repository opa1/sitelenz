#!/usr/bin/env node
/**
 * Registers the committed agent card in the Concordium TESTNET Agent Registry
 * (CIS-8004), signed by Account A.
 *
 * Without --send it only checks and dry-runs: nothing is submitted. Every check
 * runs again with --send, and any failure refuses to send. It submits at most
 * once, never retries, and never prints the key.
 *
 *   node --env-file=.env scripts/registry-submit.mjs register
 *   node --env-file=.env scripts/registry-submit.mjs register --send
 *
 * Reads CONCORDIUM_SITELENZ_ACCOUNT and CONCORDIUM_SITELENZ_KEY. The node, the
 * contract, the owner and the card URL are fixed below on purpose.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  AccountAddress,
  BlockHash,
  buildBasicAccountSigner,
  CcdAmount,
  ContractAddress,
  Energy,
  Parameter,
  ReceiveName,
  signMessage,
  Transaction,
  TransactionExpiry,
  TransactionHash,
  verifyMessageSignature,
} from '@concordium/web-sdk';
import {
  ConcordiumGRPCNodeClient,
  credentials,
} from '@concordium/web-sdk/nodejs';

const NODE_HOST = 'grpc.testnet.concordium.com';
const NODE_PORT = 20000;
const TESTNET_GENESIS =
  '4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796';
const MCP_URL = 'https://agent-registry-mcp.concordium.com/mcp';
const OWNER = '3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht';
const AGENT_URI = 'https://staging.sitelenz.online/.well-known/agent-card.json';
const CONTRACT = { index: 12802, subindex: 0 };
const CONTRACT_NAME = 'CIS-8004';
const RECEIVE_NAME = `${CONTRACT_NAME}.register`;
/** The dry run used 2151; unused energy is not charged. */
const MAX_EXECUTION_ENERGY = 6000n;
const EXPIRY_MINUTES = 5;
const FINALIZATION_TIMEOUT_MS = 120_000;

const file = (path) => new URL(`../${path}`, import.meta.url);
/** Written before sending, so a second --send is refused. */
const RECORD = file('agent-card/registration.json');

const key = process.env.CONCORDIUM_SITELENZ_KEY;
const redact = (text) =>
  key ? String(text).split(key).join('[redacted]') : String(text);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ccd = (micro) => `${(Number(micro) / 1e6).toFixed(6)} CCD`;

class Refusal extends Error {}
function require_(condition, passed, refused = passed) {
  if (!condition) throw new Refusal(refused);
  console.log(`  ok   ${passed}`);
}

async function mcp(name, args) {
  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'user-agent': 'registry-client',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { ...args, network: 'testnet' } },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`registry HTTP ${response.status}`);
  // Plain JSON, or one JSON message in a server-sent event.
  const body = JSON.parse(
    text.trimStart().startsWith('{')
      ? text
      : text
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5))
          .join(''),
  );
  const content = body.result?.content?.[0]?.text;
  if (body.error || body.result?.isError || !content) {
    throw new Error(
      `${name}: ${body.error?.message ?? content ?? 'no result'}`,
    );
  }
  return JSON.parse(content);
}

/**
 * The register parameter, built here rather than taken from the registry:
 * Some(agent_uri), Some(metadata_hash), no external reference, no metadata.
 */
function registerParameter(uri, hashHex) {
  const u32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const some = Buffer.from([1]);
  const bytes = Buffer.from(uri, 'utf8');
  return Buffer.concat([
    some,
    u32(bytes.length),
    bytes,
    some,
    Buffer.from(hashHex, 'hex'),
    Buffer.from([0]),
    u32(0),
  ]).toString('hex');
}

async function main() {
  const args = process.argv.slice(2);
  const send = args.includes('--send');
  if (
    args[0] !== 'register' ||
    args.slice(1).some((a) => a !== '--send') ||
    args.length > 2
  ) {
    throw new Refusal('usage: registry-submit.mjs register [--send]');
  }
  console.log(send ? 'MODE: SEND' : 'MODE: dry run (nothing will be sent)');
  console.log('\nchecks');

  // --- testnet only ----------------------------------------------------------
  const client = new ConcordiumGRPCNodeClient(
    NODE_HOST,
    NODE_PORT,
    credentials.createSsl(),
  );
  const consensus = await client.getConsensusStatus();
  const genesis = BlockHash.toHexString(consensus.genesisBlock);
  require_(
    genesis === TESTNET_GENESIS,
    `node ${NODE_HOST} is Concordium testnet`,
    `node ${NODE_HOST} is NOT Concordium testnet (genesis ${genesis})`,
  );

  // --- the key belongs to A --------------------------------------------------
  require_(
    process.env.CONCORDIUM_SITELENZ_ACCOUNT === OWNER,
    `configured account is Account A (${OWNER})`,
    'CONCORDIUM_SITELENZ_ACCOUNT is not Account A',
  );
  require_(
    /^[0-9a-fA-F]{64}$/.test(key ?? ''),
    'key is 64 hex characters (not shown)',
    'CONCORDIUM_SITELENZ_KEY is missing or not 64 hex characters (not shown)',
  );
  const sender = AccountAddress.fromBase58(OWNER);
  const account = await client.getAccountInfo(sender);
  const signer = buildBasicAccountSigner(key);
  const proof = 'sitelenz-registry-key-check';
  require_(
    await verifyMessageSignature(
      proof,
      await signMessage(sender, proof, signer),
      account,
    ),
    'the key belongs to A (offline message signature verified)',
    'the key does NOT belong to A',
  );

  // --- A owns no agent yet ---------------------------------------------------
  const owned = await mcp('check_account_badges', { owner_account: OWNER });
  require_(
    owned.network === 'testnet' &&
      owned.account === OWNER &&
      owned.agent_count === 0 &&
      Array.isArray(owned.agents) &&
      owned.agents.length === 0,
    'A owns no registered agent (registry indexer)',
    `A already owns an agent, or the answer was unexpected: agent_count=${owned.agent_count}`,
  );
  require_(
    !existsSync(RECORD),
    'no earlier submission recorded',
    'agent-card/registration.json exists: a registration was already submitted. Check its hash on chain.',
  );

  // --- nothing pending -------------------------------------------------------
  const next = await client.getNextAccountNonce(sender);
  require_(
    next.allFinal && next.nonce.value === account.accountNonce.value,
    `nothing pending for A (next nonce ${next.nonce.value})`,
    `A has a pending transaction (next ${next.nonce.value}, finalized ${account.accountNonce.value})`,
  );

  // --- the card, committed and live ------------------------------------------
  const bytes = readFileSync(file('agent-card/sitelenz.agent-card.json'));
  const hash = sha256(bytes);
  const card = JSON.parse(bytes.toString('utf8'));
  const badge = card.capabilities?.extensions?.[0]?.params;
  require_(
    card.url === AGENT_URI && badge?.owner?.account?.endsWith(`:${OWNER}`),
    'committed card names the staging URL and A as owner',
    'the committed card has another URL or owner',
  );
  const live = await fetch(AGENT_URI, {
    redirect: 'error',
    headers: { 'accept-encoding': 'gzip, br, zstd' },
    signal: AbortSignal.timeout(20_000),
  });
  const served = Buffer.from(await live.arrayBuffer());
  require_(
    live.status === 200 &&
      !live.headers.get('content-encoding') &&
      sha256(served) === hash,
    `live card is the committed file (${served.length} bytes, sha256 ${hash})`,
    `live card differs: HTTP ${live.status}, encoding ${live.headers.get('content-encoding')}, sha256 ${sha256(served)}, expected ${hash}`,
  );

  // --- the contract and the parameter ----------------------------------------
  const address = ContractAddress.create(CONTRACT.index, CONTRACT.subindex);
  const instance = await client.getInstanceInfo(address);
  const expectedModule = JSON.parse(
    readFileSync(file('agent-card/contract-info.json'), 'utf8'),
  ).cis8004_module_ref;
  const moduleRef = String(
    instance.sourceModule.moduleRef ?? instance.sourceModule,
  );
  require_(
    String(instance.name.value ?? instance.name) === `init_${CONTRACT_NAME}` &&
      moduleRef === expectedModule,
    `contract <${CONTRACT.index},0> is ${CONTRACT_NAME}, module as recorded`,
    `contract <${CONTRACT.index},0> changed: module ${moduleRef}`,
  );

  const parameterHex = registerParameter(AGENT_URI, hash);
  const built = await mcp('build_register', {
    sender: OWNER,
    agent_uri: AGENT_URI,
    metadata_hash_hex: hash,
  });
  require_(
    built.network === 'testnet' &&
      built.sender === OWNER &&
      built.receive_name === RECEIVE_NAME &&
      built.contract_address?.index === CONTRACT.index &&
      built.contract_address?.subindex === CONTRACT.subindex &&
      built.parameter_hex === parameterHex,
    'build_register returns exactly the parameter built here',
    `build_register differs: ${built.receive_name} ${JSON.stringify(built.contract_address)} ${built.parameter_hex}`,
  );

  // --- dry run and cost ------------------------------------------------------
  const parameter = Parameter.fromHexString(parameterHex);
  const receiveName = ReceiveName.fromString(RECEIVE_NAME);
  const simulated = await client.invokeContract({
    contract: address,
    method: receiveName,
    parameter,
    invoker: sender,
    energy: Energy.create(MAX_EXECUTION_ENERGY),
  });
  require_(
    simulated.tag === 'success',
    `dry run succeeds (${simulated.usedEnergy?.value} execution energy)`,
    `dry run fails: ${JSON.stringify(simulated.reason, (_, v) => (typeof v === 'bigint' ? String(v) : v))}`,
  );

  const transaction = Transaction.updateContract(
    {
      amount: CcdAmount.zero(),
      address,
      receiveName,
      message: parameter,
    },
    Energy.create(MAX_EXECUTION_ENERGY),
  )
    .addMetadata({
      sender,
      nonce: next.nonce,
      expiry: TransactionExpiry.futureMinutes(EXPIRY_MINUTES),
    })
    .build();
  const maxEnergy = BigInt(Transaction.getEnergyCost(transaction).value);
  const expectedEnergy =
    maxEnergy - MAX_EXECUTION_ENERGY + BigInt(simulated.usedEnergy.value);
  const { euroPerEnergy, microGTUPerEuro } =
    await client.getBlockChainParameters();
  const fee = (energy) =>
    (energy * euroPerEnergy.numerator * microGTUPerEuro.numerator) /
    (euroPerEnergy.denominator * microGTUPerEuro.denominator);
  const available = account.accountAvailableBalance.microCcdAmount;
  require_(
    available >= fee(maxEnergy),
    `A can pay the maximum fee (${ccd(available)} available)`,
    `A has ${ccd(available)}, less than the maximum fee ${ccd(fee(maxEnergy))}`,
  );

  console.log(`
transaction
  signed by        A ${OWNER}
  type             contract update, amount 0 CCD
  contract         <${CONTRACT.index},${CONTRACT.subindex}>
  entrypoint       ${RECEIVE_NAME}
  nonce            ${next.nonce.value}
  expiry           ${EXPIRY_MINUTES} minutes after building
  agent URI        ${AGENT_URI}
  metadata hash    ${hash}
  external ref     none
  extra metadata   none
  parameter        ${parameterHex}
  execution limit  ${MAX_EXECUTION_ENERGY} energy (${maxEnergy} in total)
  expected fee     about ${ccd(fee(expectedEnergy))} (${expectedEnergy} energy)
  maximum fee      ${ccd(fee(maxEnergy))}`);

  if (!send) {
    console.log(
      '\nDry run only. Nothing was signed or sent. Re-run with --send.',
    );
    return;
  }

  // --- send exactly once -----------------------------------------------------
  const signed = await Transaction.signAndFinalize(transaction, signer);
  const txHash = Buffer.from(
    Transaction.getAccountTransactionHash(signed),
  ).toString('hex');
  const record = {
    network: 'testnet',
    step: 'register',
    txHash,
    sender: OWNER,
    nonce: String(next.nonce.value),
    agentUri: AGENT_URI,
    metadataHash: hash,
    submittedAt: new Date().toISOString(),
  };
  // 'wx' fails if the file appeared meanwhile.
  writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' });
  console.log(`\ntx hash   ${txHash}`);
  console.log(`explorer  https://ccdexplorer.io/testnet/transaction/${txHash}`);

  let status;
  try {
    const nodeHash = String(await client.sendTransaction(signed));
    if (nodeHash !== txHash) {
      console.log(`node returned a different hash: ${nodeHash}`);
      record.nodeHash = nodeHash;
    }
    status = await client.waitForTransactionFinalization(
      TransactionHash.fromHexString(nodeHash),
      FINALIZATION_TIMEOUT_MS,
    );
  } catch (error) {
    throw new Error(
      `${error.message}\nDo NOT run --send again. Look the hash up first; agent-card/registration.json blocks a second send.`,
    );
  }

  const { summary } = status;
  const text = JSON.stringify(
    summary,
    (_, v) => (typeof v === 'bigint' ? String(v) : v),
    2,
  );
  Object.assign(record, {
    blockHash: BlockHash.toHexString(status.blockHash),
    energy: String(summary.energyCost?.value),
    feeMicroCcd: String(summary.cost),
    outcome: summary.transactionType,
  });
  writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`\nfinalized in block ${record.blockHash}\n${text}`);
  if (summary.transactionType !== 'update') {
    throw new Error('The transaction was finalized but REJECTED (see above)');
  }
  console.log(`\nfee ${ccd(summary.cost)}`);
  // The token id comes from the registry's indexer, which can lag a little.
  const after = await mcp('check_account_badges', { owner_account: OWNER });
  console.log(
    `agents owned by A now: ${JSON.stringify(after.agents, null, 2)}`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(
      error instanceof Refusal
        ? `\nREFUSED: ${redact(error.message)}`
        : `\nfailed: ${redact(error?.message ?? error)}`,
    );
    process.exit(1);
  });
