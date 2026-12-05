import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, type ConfigResult } from './config.js';
import { createServer } from './server.js';
import {
  ADDR_BUYER,
  ADDR_SELLER,
  fakeRegistry,
  fakeX402,
  makeConfig,
  offer,
  paymentRequired,
  settled,
  tempDir,
  TEST_KEY,
  TX,
} from './testkit.js';

type Env = Record<string, string>;

/** Collects everything written to stdout and stderr while it is running. */
function captureStreams() {
  const chunks: string[] = [];
  const out = process.stdout.write.bind(process.stdout);
  const err = process.stderr.write.bind(process.stderr);
  const grab = (chunk: unknown) => {
    chunks.push(
      typeof chunk === 'string'
        ? chunk
        : Buffer.from(chunk as Uint8Array).toString('utf8'),
    );
  };
  process.stdout.write = (chunk: unknown, ...rest: unknown[]) => {
    grab(chunk);
    return (out as (...a: unknown[]) => boolean)(chunk, ...rest);
  };
  process.stderr.write = (chunk: unknown, ...rest: unknown[]) => {
    grab(chunk);
    return (err as (...a: unknown[]) => boolean)(chunk, ...rest);
  };
  return {
    text: () => chunks.join(''),
    stop() {
      process.stdout.write = out;
      process.stderr.write = err;
    },
  };
}

async function connect(
  env: Env,
  steps: Array<() => Response | Promise<Response>> = [],
  opts: {
    sign?: (k: string) => Error;
    balance?: bigint | null;
    fetchThrows?: (key: string) => Error;
  } = {},
) {
  const configResult: ConfigResult = loadConfig({
    CCD_ACCOUNT: ADDR_BUYER,
    CCD_KEY: TEST_KEY,
    CCD_DATA_DIR: tempDir(),
    ...env,
  });
  const config = configResult.ok ? configResult.config : makeConfig();
  const server = createServer({
    configResult,
    fetcher: async () => {
      if (opts.fetchThrows) throw opts.fetchThrows(config.key);
      const step = steps.shift();
      if (!step) throw new Error('unexpected request');
      return step();
    },
    http: (c) => fakeX402(c, opts.sign).http,
    registryCall: () => fakeRegistry([{ owner: ADDR_SELLER, tokenId: 1597 }]),
    balance: async () =>
      opts.balance === undefined ? 123_456_789n : opts.balance,
    now: () => new Date('2026-12-05T12:00:00Z'),
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(b), client.connect(a)]);
  return {
    client,
    config,
    dataDir: configResult.ok ? configResult.config.dataDir : '',
  };
}

const call = async (
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) =>
  (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: Array<{ text: string }>;
    structuredContent?: Record<string, unknown>;
  };

test('three tools, and only three', async () => {
  const { client } = await connect({});
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'check_payee',
    'wallet_status',
    'x402_fetch',
  ]);
});

test('wallet_status: network, address, balance, caps, spent, remaining, never the key', async () => {
  const { client } = await connect({});
  const out = await call(client, 'wallet_status');
  assert.ok(!out.isError);
  assert.deepEqual(out.structuredContent, {
    network: 'testnet',
    address: ADDR_BUYER,
    balanceCcd: '123.456789',
    caps: { perCallCcd: '10', dailyCcd: '50', totalCcd: '200' },
    spent: {
      todayCcd: '0',
      totalCcd: '0',
      utcDay: '2026-12-05',
      ledgerStarted: '2026-12-05T12:00:00.000Z',
    },
    remaining: { todayCcd: '50', totalCcd: '200', nextPaymentUpToCcd: '10' },
    onlyPayVerifiedAgents: true,
    note: 'Spent includes payments whose settlement is unconfirmed.',
  });
});

test('wallet_status: an unreachable node gives a null balance, not an error', async () => {
  const { client } = await connect({}, [], { balance: null });
  const out = await call(client, 'wallet_status');
  assert.ok(!out.isError);
  assert.equal(out.structuredContent?.balanceCcd, null);
  assert.match(String(out.structuredContent?.balanceNote), /could not be read/);
});

test('check_payee: verdict from the registry', async () => {
  const { client } = await connect({});
  const ok = await call(client, 'check_payee', { address: ADDR_SELLER });
  assert.equal(ok.structuredContent?.verified, true);
  assert.match(String(ok.structuredContent?.verdict), /^Verified/);
  const no = await call(client, 'check_payee', { address: ADDR_BUYER });
  assert.equal(no.structuredContent?.verified, false);
});

test('x402_fetch end to end: paid, recorded, and wallet_status shows the spend', async () => {
  const steps = [
    () => paymentRequired([offer(makeConfig())]),
    () => settled({ analyzeJobId: 'sl_aj_9' }, TX),
  ];
  const { client } = await connect({}, steps);
  const out = await call(client, 'x402_fetch', {
    url: 'https://api.example/v1/analyze/technology',
    method: 'POST',
    body: { url: 'https://example.com' },
  });
  assert.ok(!out.isError);
  assert.equal(
    (out.structuredContent?.payment as { txHash: string }).txHash,
    TX,
  );
  assert.equal(
    (out.structuredContent?.payment as { amountCcd: string }).amountCcd,
    '0.788',
  );
  const status = await call(client, 'wallet_status');
  assert.deepEqual(status.structuredContent?.spent, {
    todayCcd: '0.788',
    totalCcd: '0.788',
    utcDay: '2026-12-05',
    ledgerStarted: '2026-12-05T12:00:00.000Z',
  });
});

test('x402_fetch: a refusal is a clear tool error', async () => {
  const steps = [
    () => paymentRequired([offer(makeConfig(), { amount: '20000000' })]),
  ];
  const { client } = await connect({}, steps);
  const out = await call(client, 'x402_fetch', {
    url: 'https://api.example/x',
  });
  assert.equal(out.isError, true);
  assert.equal(out.structuredContent?.refused, true);
  assert.equal(out.structuredContent?.code, 'per_call_cap');
});

test('invalid settings: every tool says what to fix, and never shows the key', async () => {
  const secret = 'ZZ-this-is-not-hex-but-looks-secret';
  const { client } = await connect({ CCD_KEY: secret, CCD_NETWORK: 'moon' });
  for (const [name, args] of [
    ['wallet_status', {}],
    ['check_payee', { address: ADDR_SELLER }],
    ['x402_fetch', { url: 'https://a.example/' }],
  ] as const) {
    const out = await call(client, name, args);
    assert.equal(out.isError, true);
    assert.match(out.content[0]!.text, /settings are not valid/);
    assert.ok(!out.content[0]!.text.includes(secret));
  }
});

// ---- the key never leaves ----

test('the key appears nowhere: tool output, stdout, stderr or the ledger, on success and failure', async () => {
  const capture = captureStreams();
  const outputs: string[] = [];
  const scenarios: Array<{
    env: Env;
    steps: Array<() => Response | Promise<Response>>;
    opts: Parameters<typeof connect>[2];
    tool: string;
    args: Record<string, unknown>;
  }> = [
    // success
    {
      env: {},
      steps: [
        () => paymentRequired([offer(makeConfig())]),
        () => settled({ ok: 1 }, TX),
      ],
      opts: {},
      tool: 'x402_fetch',
      args: { url: 'https://a.example/x' },
    },
    // cap refusal
    {
      env: { CCD_CAP_PER_CALL: '0.1' },
      steps: [() => paymentRequired([offer(makeConfig())])],
      opts: {},
      tool: 'x402_fetch',
      args: { url: 'https://a.example/x' },
    },
    // the signer fails and its error message contains the key
    {
      env: {},
      steps: [() => paymentRequired([offer(makeConfig())])],
      opts: { sign: (k) => new Error(`bad signer for key ${k}`) },
      tool: 'x402_fetch',
      args: { url: 'https://a.example/x' },
    },
    // the network fails and its error message contains the key
    {
      env: {},
      steps: [],
      opts: {
        fetchThrows: (k) => new Error(`connect failed (${k.toUpperCase()})`),
      },
      tool: 'x402_fetch',
      args: { url: 'https://a.example/x' },
    },
    // a server that echoes the key back in its body
    {
      env: {},
      steps: [() => new Response(`your key is ${TEST_KEY}`, { status: 200 })],
      opts: {},
      tool: 'x402_fetch',
      args: { url: 'https://a.example/x' },
    },
    // status, payee check, blocked address
    { env: {}, steps: [], opts: {}, tool: 'wallet_status', args: {} },
    {
      env: {},
      steps: [],
      opts: {},
      tool: 'check_payee',
      args: { address: ADDR_SELLER },
    },
    {
      env: {},
      steps: [],
      opts: {},
      tool: 'x402_fetch',
      args: { url: 'http://127.0.0.1:9/' },
    },
  ];
  const dirs: string[] = [];
  try {
    for (const s of scenarios) {
      const { client, dataDir } = await connect(s.env, s.steps, s.opts);
      dirs.push(dataDir);
      const out = await call(client, s.tool, s.args);
      outputs.push(JSON.stringify(out));
    }
  } finally {
    capture.stop();
  }
  const lower = TEST_KEY.toLowerCase();
  for (const text of [...outputs, capture.text()]) {
    assert.ok(!text.toLowerCase().includes(lower), 'the key leaked');
  }
  assert.ok(
    outputs.some((o) => o.includes('[redacted]')),
    'the redaction was exercised',
  );
  for (const dir of dirs) {
    for (const file of readdirSync(dir)) {
      assert.ok(
        !readFileSync(join(dir, file), 'utf8').toLowerCase().includes(lower),
      );
    }
  }
});

// ---- the real process ----

const here = dirname(fileURLToPath(import.meta.url));
const entry = join(here, 'index.js');

async function runProcess(env: Env) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: { ...(process.env as Env), ...env },
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
  const client = new Client({ name: 'e2e', version: '1.0.0' });
  await client.connect(transport);
  return { client, stderr: () => stderr, close: () => client.close() };
}

test('the real process: nothing the key could be in leaves it, with good and bad settings', async () => {
  const outputs: string[] = [];
  const base = {
    CCD_ACCOUNT: ADDR_BUYER,
    CCD_KEY: TEST_KEY,
    CCD_DATA_DIR: tempDir(),
    CCD_GRPC_HOST: '127.0.0.1',
    CCD_GRPC_PORT: '1',
    CCD_GRPC_TLS: 'false',
    CCD_REGISTRY_URL: 'http://127.0.0.1:1/mcp',
  };

  const good = await runProcess(base);
  const { tools } = await good.client.listTools();
  assert.equal(tools.length, 3);
  for (const [name, args] of [
    ['wallet_status', {}],
    ['check_payee', { address: ADDR_SELLER }],
    ['x402_fetch', { url: 'http://169.254.169.254/latest/meta-data' }],
    ['x402_fetch', { url: 'http://localhost:1/' }],
  ] as const) {
    outputs.push(
      JSON.stringify(await good.client.callTool({ name, arguments: args })),
    );
  }
  const goodStderr = good.stderr();
  await good.close();

  const bad = await runProcess({
    ...base,
    CCD_NETWORK: 'moon',
    CCD_CAP_PER_CALL: 'x',
  });
  outputs.push(
    JSON.stringify(
      await bad.client.callTool({ name: 'wallet_status', arguments: {} }),
    ),
  );
  const badStderr = bad.stderr();
  await bad.close();

  for (const text of [...outputs, goodStderr, badStderr]) {
    assert.ok(!text.toLowerCase().includes(TEST_KEY.toLowerCase()));
  }
  assert.match(badStderr, /settings are not valid/);
  // the blocked requests were refused as such, and the balance is just null
  assert.match(outputs[2]!, /blocked_address/);
  assert.match(outputs[3]!, /blocked_address/);
  assert.match(outputs[0]!, /balanceCcd":null|"balanceCcd": null/);
});
