#!/usr/bin/env node
/**
 * Writes to the Concordium TESTNET Agent Registry (CIS-8004), signed by
 * Account A:
 *
 *   register   registers the first committed card (done once, 1 Dec 2026)
 *   set-uri    points the registered agent at the version 2 card, setting its
 *              URI and hash in one transaction
 *
 * Without --send it only checks and dry-runs: nothing is submitted. Every check
 * runs again with --send, and any failure refuses to send. It submits at most
 * once per command, never retries, and never prints the key.
 *
 *   node --env-file=.env scripts/registry-submit.mjs set-uri
 *   node --env-file=.env scripts/registry-submit.mjs set-uri --send
 *
 * Reads CONCORDIUM_SITELENZ_ACCOUNT and CONCORDIUM_SITELENZ_KEY. The node, the
 * contract, the owner and the card URLs are fixed below on purpose.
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
const CAIP2 = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
const MCP_URL = 'https://agent-registry-mcp.concordium.com/mcp';
const OWNER = '3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht';
const ORIGIN = 'https://staging.sitelenz.online';
const CARDS = {
  v1: {
    uri: `${ORIGIN}/.well-known/agent-card.json`,
    path: 'agent-card/sitelenz.agent-card.json',
  },
  v2: {
    uri: `${ORIGIN}/.well-known/agent-card.v2.json`,
    path: 'agent-card/sitelenz.agent-card.v2.json',
  },
};
const CONTRACT = { index: 12802, subindex: 0 };
const CONTRACT_NAME = 'CIS-8004';
/** Dry runs used 2151 (register) and about 1631 (set-uri). */
const MAX_EXECUTION_ENERGY = 6000n;
const EXPIRY_MINUTES = 5;
const FINALIZATION_TIMEOUT_MS = 120_000;

const file = (path) => new URL(`../${path}`, import.meta.url);
/** Written before sending, so a second --send is refused. */
const RECORDS = {
  register: 'agent-card/registration.json',
  'set-uri': 'agent-card/set-uri.json',
};

const key = process.env.CONCORDIUM_SITELENZ_KEY;
const redact = (text) =>
  key ? String(text).split(key).join('[redacted]') : String(text);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ccd = (micro) => `${(Number(micro) / 1e6).toFixed(6)} CCD`;
const json = (value) =>
  JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v), 2);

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

// --- parameters, built here rather than taken from the registry --------------
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const some = (bytes) => Buffer.concat([Buffer.from([1]), bytes]);
const someString = (text) => {
  const bytes = Buffer.from(text, 'utf8');
  return some(Buffer.concat([u32(bytes.length), bytes]));
};
const someHash = (hex) => some(Buffer.from(hex, 'hex'));

/** Some(agent_uri), Some(metadata_hash), no external reference, no metadata. */
const registerParameter = (uri, hash) =>
  Buffer.concat([
    someString(uri),
    someHash(hash),
    Buffer.from([0]),
    u32(0),
  ]).toString('hex');

/** CIS-2 TokenIdU64 (length 8, little endian), Some(uri), Some(hash). */
const setUriParameter = (tokenId, uri, hash) => {
  const id = Buffer.alloc(9);
  id.writeUInt8(8);
  id.writeBigUInt64LE(BigInt(tokenId), 1);
  return Buffer.concat([id, someString(uri), someHash(hash)]).toString('hex');
};

/**
 * The hash the chain uses: SHA-256 of the whole block item, kind byte included.
 * Do NOT use the SDK's getAccountTransactionHash: it leaves that byte out and
 * gives a hash the chain does not know (seen on the registration, 1 Dec 2026).
 */
const transactionHash = (signed) =>
  sha256(Buffer.from(Transaction.serializeBlockItem(signed)));

// --- shared checks -----------------------------------------------------------
async function connect() {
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
  return client;
}

async function ownerAccount(client) {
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
  return { sender, account, signer };
}

function notSubmittedYet(command) {
  require_(
    !existsSync(file(RECORDS[command])),
    `no earlier ${command} submission recorded`,
    `${RECORDS[command]} exists: ${command} was already submitted. Check its hash on chain.`,
  );
}

async function nothingPending(client, { sender, account }) {
  const next = await client.getNextAccountNonce(sender);
  require_(
    next.allFinal && next.nonce.value === account.accountNonce.value,
    `nothing pending for A (next nonce ${next.nonce.value})`,
    `A has a pending transaction (next ${next.nonce.value}, finalized ${account.accountNonce.value})`,
  );
  return next.nonce;
}

/** The committed card, checked for its own URL and owner. */
function committedCard({ uri, path }) {
  const bytes = readFileSync(file(path));
  const card = JSON.parse(bytes.toString('utf8'));
  const badge = card.capabilities?.extensions?.[0]?.params;
  require_(
    card.url === uri && badge?.owner?.account?.endsWith(`:${OWNER}`),
    `${path} names ${uri} and A as owner`,
    `${path} has another URL or owner`,
  );
  return { bytes, badge, hash: sha256(bytes) };
}

async function liveCard(uri, expectedHash, what) {
  const live = await fetch(uri, {
    redirect: 'error',
    headers: { 'accept-encoding': 'gzip, br, zstd' },
    signal: AbortSignal.timeout(20_000),
  });
  const served = Buffer.from(await live.arrayBuffer());
  require_(
    live.status === 200 &&
      !live.headers.get('content-encoding') &&
      sha256(served) === expectedHash,
    `${what} (${served.length} bytes, sha256 ${expectedHash})`,
    `${what}: NO. ${uri} answered HTTP ${live.status}, encoding ${live.headers.get('content-encoding')}, sha256 ${sha256(served)}, expected ${expectedHash}`,
  );
}

async function contract(client) {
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
  return address;
}

// --- the two commands: their checks, and the call each one makes -------------
async function register(client) {
  const owner = await ownerAccount(client);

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
  notSubmittedYet('register');
  const nonce = await nothingPending(client, owner);

  const card = committedCard(CARDS.v1);
  await liveCard(CARDS.v1.uri, card.hash, 'live card is the committed file');
  const address = await contract(client);

  return {
    owner,
    nonce,
    address,
    method: `${CONTRACT_NAME}.register`,
    parameterHex: registerParameter(CARDS.v1.uri, card.hash),
    tool: 'build_register',
    toolArgs: { agent_uri: CARDS.v1.uri, metadata_hash_hex: card.hash },
    summary: [
      ['agent URI', CARDS.v1.uri],
      ['metadata hash', card.hash],
      ['external ref', 'none'],
      ['extra metadata', 'none'],
    ],
    after: async () => {
      const now = await mcp('check_account_badges', { owner_account: OWNER });
      console.log(`agents owned by A now: ${json(now.agents)}`);
    },
  };
}

async function setUri(client) {
  const owner = await ownerAccount(client);

  require_(
    existsSync(file(RECORDS.register)),
    'a registration is recorded',
    `${RECORDS.register} is missing: nothing is registered`,
  );
  const registration = JSON.parse(readFileSync(file(RECORDS.register), 'utf8'));
  const tokenId = String(registration.tokenId);
  const old = sha256(readFileSync(file(CARDS.v1.path)));
  const agent = await mcp('agent_of', { token_id: tokenId });
  require_(
    agent.network === 'testnet' &&
      agent.owner_account === OWNER &&
      agent.status === 'Active' &&
      agent.token_address === registration.tokenAddress,
    `token ${tokenId} (${agent.token_address}) is Active and owned by A`,
    `token ${tokenId} is not an Active agent of A with the recorded address: ${json(agent)}`,
  );
  require_(
    agent.agent_uri === CARDS.v1.uri && agent.metadata_hash_hex === old,
    'the chain still points at the first card',
    `the chain does not point at the first card (already updated?): ${agent.agent_uri} ${agent.metadata_hash_hex}`,
  );
  notSubmittedYet('set-uri');
  const nonce = await nothingPending(client, owner);

  const card = committedCard(CARDS.v2);
  const expectedToken = `${CAIP2}/cis-2:${registration.tokenAddress}`;
  require_(
    card.badge.tokenAddress === expectedToken,
    `the new card's badge names ${expectedToken}`,
    `the new card's badge names ${card.badge.tokenAddress}, not ${expectedToken}`,
  );
  await liveCard(
    CARDS.v2.uri,
    card.hash,
    'the new card is live, byte for byte',
  );
  // Switching the first URL early would break verification until set-uri.
  await liveCard(
    CARDS.v1.uri,
    old,
    'the URL on chain still serves the card the chain expects',
  );
  const address = await contract(client);

  return {
    owner,
    nonce,
    address,
    method: `${CONTRACT_NAME}.setAgentURI`,
    parameterHex: setUriParameter(tokenId, CARDS.v2.uri, card.hash),
    tool: 'build_set_agent_uri',
    toolArgs: {
      token_id: tokenId,
      agent_uri: CARDS.v2.uri,
      metadata_hash_hex: card.hash,
    },
    summary: [
      ['token id', tokenId],
      ['old agent URI', CARDS.v1.uri],
      ['new agent URI', CARDS.v2.uri],
      ['old hash', old],
      ['new hash', card.hash],
    ],
    after: async () => {
      const verified = await mcp('verify_agent_card', { token_id: tokenId });
      console.log(
        `verify_agent_card match: ${verified.match} (${verified.on_chain_uri})`,
      );
      const badge = await mcp('check_badge', {
        id: registration.tokenAddress,
      });
      console.log(`check_badge badge_valid: ${badge.badge_valid}`);
      console.log(`issues: ${json(badge.issues)}`);
    },
  };
}

// --- dry run, then send once -------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  const [command, flag] = args;
  const commands = { register, 'set-uri': setUri };
  if (
    !Object.hasOwn(commands, command ?? '') ||
    args.length > 2 ||
    (flag !== undefined && flag !== '--send')
  ) {
    throw new Refusal('usage: registry-submit.mjs register|set-uri [--send]');
  }
  const send = flag === '--send';
  console.log(
    `${command}: ${send ? 'SEND' : 'dry run (nothing will be sent)'}`,
  );
  console.log('\nchecks');

  const client = await connect();
  const call = await commands[command](client);
  const { owner, address, parameterHex } = call;

  const built = await mcp(call.tool, { ...call.toolArgs, sender: OWNER });
  require_(
    built.network === 'testnet' &&
      built.sender === OWNER &&
      built.receive_name === call.method &&
      built.contract_address?.index === CONTRACT.index &&
      built.contract_address?.subindex === CONTRACT.subindex &&
      built.parameter_hex === parameterHex,
    `${call.tool} returns exactly the parameter built here`,
    `${call.tool} differs: ${built.receive_name} ${JSON.stringify(built.contract_address)} ${built.parameter_hex}`,
  );

  const parameter = Parameter.fromHexString(parameterHex);
  const receiveName = ReceiveName.fromString(call.method);
  const simulated = await client.invokeContract({
    contract: address,
    method: receiveName,
    parameter,
    invoker: owner.sender,
    energy: Energy.create(MAX_EXECUTION_ENERGY),
  });
  require_(
    simulated.tag === 'success',
    `dry run succeeds (${simulated.usedEnergy?.value} execution energy)`,
    `dry run fails: ${json(simulated.reason)}`,
  );

  const transaction = Transaction.updateContract(
    { amount: CcdAmount.zero(), address, receiveName, message: parameter },
    Energy.create(MAX_EXECUTION_ENERGY),
  )
    .addMetadata({
      sender: owner.sender,
      nonce: call.nonce,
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
  const available = owner.account.accountAvailableBalance.microCcdAmount;
  require_(
    available >= fee(maxEnergy),
    `A can pay the maximum fee (${ccd(available)} available)`,
    `A has ${ccd(available)}, less than the maximum fee ${ccd(fee(maxEnergy))}`,
  );

  const rows = [
    ['signed by', `A ${OWNER}`],
    ['type', 'contract update, amount 0 CCD'],
    ['contract', `<${CONTRACT.index},${CONTRACT.subindex}>`],
    ['entrypoint', call.method],
    ['nonce', call.nonce.value],
    ['expiry', `${EXPIRY_MINUTES} minutes after building`],
    ...call.summary,
    ['parameter', parameterHex],
    [
      'execution limit',
      `${MAX_EXECUTION_ENERGY} energy (${maxEnergy} in total)`,
    ],
    [
      'expected fee',
      `about ${ccd(fee(expectedEnergy))} (${expectedEnergy} energy)`,
    ],
    ['maximum fee', ccd(fee(maxEnergy))],
  ];
  console.log('\ntransaction');
  for (const [name, value] of rows) {
    console.log(`  ${name.padEnd(16)} ${value}`);
  }

  if (!send) {
    console.log(
      '\nDry run only. Nothing was signed or sent. Re-run with --send.',
    );
    return;
  }

  // --- send exactly once -----------------------------------------------------
  const signed = await Transaction.signAndFinalize(transaction, owner.signer);
  const txHash = transactionHash(signed);
  const recordFile = file(RECORDS[command]);
  const record = {
    network: 'testnet',
    step: command,
    txHash,
    sender: OWNER,
    nonce: String(call.nonce.value),
    parameter: parameterHex,
    submittedAt: new Date().toISOString(),
  };
  const save = (options) =>
    writeFileSync(recordFile, `${json(record)}\n`, options);
  // 'wx' fails if the file appeared meanwhile.
  save({ flag: 'wx' });
  console.log(`\ntx hash   ${txHash}`);
  console.log(`explorer  https://ccdexplorer.io/testnet/transaction/${txHash}`);

  let status;
  try {
    const nodeHash = String(await client.sendTransaction(signed));
    if (nodeHash !== txHash) {
      // The node is authoritative.
      console.log(`node returned a different hash: ${nodeHash}`);
      record.computedHash = txHash;
      record.txHash = nodeHash;
      save();
    }
    status = await client.waitForTransactionFinalization(
      TransactionHash.fromHexString(nodeHash),
      FINALIZATION_TIMEOUT_MS,
    );
  } catch (error) {
    throw new Error(
      `${error.message}\nDo NOT run --send again. Look the hash up first; ${RECORDS[command]} blocks a second send.`,
    );
  }

  const { summary } = status;
  Object.assign(record, {
    blockHash: BlockHash.toHexString(status.blockHash),
    energy: String(summary.energyCost?.value),
    feeMicroCcd: String(summary.cost),
    outcome: summary.transactionType,
  });
  save();
  console.log(`\nfinalized in block ${record.blockHash}\n${json(summary)}`);
  if (summary.transactionType !== 'update') {
    throw new Error('The transaction was finalized but REJECTED (see above)');
  }
  console.log(`\nfee ${ccd(summary.cost)}`);
  // The registry's indexer can lag a little behind the chain.
  await call.after();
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
