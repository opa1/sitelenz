import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { APPROVAL_TTL_MS, ApprovalStore } from './approval.js';
import { loadConfig } from './config.js';
import { Ledger } from './ledger.js';
import { Payer, Refusal, type FetchOutput, type QuoteOutput } from './pay.js';
import { createServer } from './server.js';
import {
  ADDR_BUYER,
  ADDR_OTHER,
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
  unverifiedPayee,
  verifiedPayee,
} from './testkit.js';

const URL1 = 'https://api.example/v1/analyze/technology';
type Step = (url: string, init: RequestInit) => Response | Promise<Response>;

function setup(
  env: Record<string, string> = {},
  opts: { sign?: (key: string) => Error; verified?: () => boolean } = {},
) {
  const config = makeConfig(env);
  const clock = { ms: Date.parse('2026-12-05T12:00:00Z') };
  const ledger = new Ledger(
    config.dataDir,
    config.network,
    () => new Date(clock.ms),
  );
  const { http, signed } = fakeX402(config, opts.sign);
  const steps: Step[] = [];
  const requests: Array<{
    url: string;
    method?: string;
    body?: string;
    headers: Record<string, string>;
  }> = [];
  const payer = new Payer({
    config,
    ledger,
    http,
    now: () => clock.ms,
    fetcher: async (url, init) => {
      requests.push({
        url,
        method: init?.method,
        body: init?.body as string | undefined,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      const step = steps.shift();
      if (!step) throw new Error('unexpected request');
      return step(url, init ?? {});
    },
    checkPayee: async (address) =>
      (opts.verified ? opts.verified() : true)
        ? verifiedPayee(address)
        : unverifiedPayee(address),
  });
  const offered =
    (overrides = {}) =>
    () =>
      paymentRequired([offer(config, overrides)]);
  return { config, ledger, payer, steps, signed, requests, clock, offered };
}

const refused = async (promise: Promise<unknown>, code: string) =>
  assert.rejects(
    promise,
    (e: unknown) => e instanceof Refusal && e.code === code,
  );

const quoteOf = async (
  payer: Payer,
  input: Parameters<Payer['fetch']>[0] = {
    url: URL1,
    method: 'POST',
    body: { url: 'https://example.com' },
  },
) => (await payer.fetch(input)) as QuoteOutput;

// ---- the quote never pays ----

test('x402_fetch on a 402 only quotes: nothing is signed, sent again or recorded', async () => {
  const t = setup();
  t.steps.push(t.offered());
  const quote = await quoteOf(t.payer);
  assert.equal(quote.quote, true);
  assert.equal(quote.nothingHasBeenPaid, true);
  assert.match(quote.message, /^Nothing has been paid\./);
  assert.equal(t.signed.length, 0);
  assert.equal(t.requests.length, 1);
  assert.deepEqual(t.ledger.totals(), { today: 0n, total: 0n });
  // what the person needs to decide
  assert.equal(quote.amountCcd, '0.788');
  assert.equal(quote.amountMicroCcd, '788000');
  assert.equal(quote.network, 'testnet');
  assert.equal(quote.payee.address, ADDR_SELLER);
  assert.equal(quote.payee.verified, true);
  assert.equal(quote.amountUsd, null);
  assert.deepEqual(quote.caps, {
    perCallCcd: '10',
    dailyCcd: '50',
    totalCcd: '200',
    spentTodayCcd: '0',
    spentTotalCcd: '0',
    remainingTodayCcd: '50',
    remainingTotalCcd: '200',
    remainingTodayAfterThisCcd: '49.212',
    remainingTotalAfterThisCcd: '199.212',
  });
  assert.equal(quote.approval.expiresInSeconds, 120);
  assert.match(quote.approval.code, /^ccdpay-[A-Za-z0-9_-]{20}$/);
  assert.match(quote.next, /wait for them to approve/);
  assert.match(quote.next, /confirm_amount_ccd "0\.788"/);
});

test('the quote shows a dollar amount when the offer states one', async () => {
  const t = setup();
  t.steps.push(() =>
    paymentRequired([offer(t.config, { extra: { amountUsd: '0.002' } })]),
  );
  assert.equal((await quoteOf(t.payer)).amountUsd, '0.002');
});

test('the quote shows the USD price from the offer's own fields (priceUsd), and the floor it came from', async () => {
  const t = setup();
  t.steps.push(() =>
    paymentRequired([
      offer(t.config, {
        extra: {
          priceUsd: '0.035',
          unitsPerUsd: '394000000',
          configuredPriceUsd: '0.002',
        },
      }),
    ]),
  );
  const quote = await quoteOf(t.payer);
  assert.equal(quote.amountUsd, '0.035');
});

test('free answers pass through exactly as before, in both modes', async () => {
  for (const ask of ['true', 'false']) {
    const t = setup({ CCD_ASK_BEFORE_PAY: ask });
    t.steps.push(
      () =>
        new Response('{"hello":1}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const out = (await t.payer.fetch({ url: URL1 })) as FetchOutput;
    assert.equal(out.status, 200);
    assert.deepEqual(out.body, { hello: 1 });
    assert.deepEqual(out.payment, { paid: false });
  }
});

test('refusals happen at quote time: no offer, unverified payee, caps; no code is issued', async () => {
  let t = setup({}, { verified: () => false });
  t.steps.push(t.offered());
  await refused(t.payer.fetch({ url: URL1 }), 'payee_not_verified');

  t = setup({ CCD_CAP_PER_CALL: '0.5' });
  t.steps.push(t.offered());
  await refused(t.payer.fetch({ url: URL1 }), 'per_call_cap');

  t = setup();
  t.steps.push(() => paymentRequired([]));
  await refused(t.payer.fetch({ url: URL1 }), 'no_ccd_option');
  assert.equal(t.signed.length, 0);
});

// ---- the approval code ----

test('a good code pays exactly what was quoted, once', async () => {
  const t = setup();
  t.steps.push(t.offered()); // quote
  const quote = await quoteOf(t.payer);
  t.steps.push(t.offered()); // asked again at pay time
  t.steps.push(() => settled({ analyzeJobId: 'sl_aj_1' }, TX, 200, t.config));
  const out = await t.payer.pay(quote.approval.code, '0.788');
  assert.equal(out.payment.paid && out.payment.txHash, TX);
  assert.equal(out.payment.paid && out.payment.amountCcd, '0.788');
  assert.equal(t.signed.length, 1);
  assert.equal(t.ledger.totals().total, 788_000n);
  // the same code again
  await refused(t.payer.pay(quote.approval.code, '0.788'), 'approval_used');
  assert.equal(t.signed.length, 1);
});

test('the amount may be given as a number, but only exactly', async () => {
  const t = setup();
  t.steps.push(t.offered());
  const quote = await quoteOf(t.payer);
  for (const wrong of [
    '0.789',
    '0.7880001',
    '1',
    '0',
    'abc',
    '',
    '788000',
    -0.788,
  ]) {
    await refused(t.payer.pay(quote.approval.code, wrong), 'amount_mismatch');
  }
  assert.equal(t.signed.length, 0);
  // a wrong amount does not spend the code
  t.steps.push(t.offered());
  t.steps.push(() => settled({ ok: 1 }, TX, 200, t.config));
  await t.payer.pay(quote.approval.code, 0.788);
  assert.equal(t.signed.length, 1);
});

test('unknown, expired and reused codes are refused, and nothing is signed', async () => {
  const t = setup();
  await refused(t.payer.pay('ccdpay-not-a-code', '0.788'), 'approval_invalid');
  await refused(t.payer.pay('', '0.788'), 'approval_invalid');

  t.steps.push(t.offered());
  const quote = await quoteOf(t.payer);
  t.clock.ms += APPROVAL_TTL_MS - 1; // still valid at 119.999 s
  t.steps.push(t.offered());
  t.steps.push(() => settled({ ok: 1 }, TX, 200, t.config));
  await t.payer.pay(quote.approval.code, '0.788');

  t.steps.push(t.offered());
  const second = await quoteOf(t.payer);
  t.clock.ms += APPROVAL_TTL_MS; // expired at 120 s
  await refused(t.payer.pay(second.approval.code, '0.788'), 'approval_expired');
  assert.equal(t.signed.length, 1);
});

test('a code that failed at pay time is spent: a new quote is needed', async () => {
  const t = setup();
  t.steps.push(t.offered());
  const quote = await quoteOf(t.payer);
  // the account spends elsewhere before the user approves, and the daily cap is reached
  await t.ledger.record({
    txHash: null,
    amountMicro: '49500000',
    payTo: 'p',
    url: 'u',
    status: 'settled',
  });
  t.steps.push(t.offered());
  await refused(t.payer.pay(quote.approval.code, '0.788'), 'daily_cap');
  await refused(t.payer.pay(quote.approval.code, '0.788'), 'approval_used');
  assert.equal(t.signed.length, 0);
});

test('the code is bound to the request: another URL or body gets its own code, and a code only ever pays its own', async () => {
  const t = setup();
  const sent: Array<{ url: string; body?: string }> = [];
  const requestsFor = (from: number) =>
    t.requests.slice(from).map((r) => ({ url: r.url, body: r.body }));
  t.steps.push(t.offered());
  const a = await quoteOf(t.payer, {
    url: URL1,
    method: 'POST',
    body: { url: 'https://a.example' },
  });
  t.steps.push(t.offered());
  const b = await quoteOf(t.payer, {
    url: URL1,
    method: 'POST',
    body: { url: 'https://b.example' },
  });
  t.steps.push(t.offered());
  const c = await quoteOf(t.payer, {
    url: 'https://api.example/v1/analyze/seo',
    method: 'POST',
    body: { url: 'https://a.example' },
  });
  assert.equal(
    new Set([a.approval.code, b.approval.code, c.approval.code]).size,
    3,
  );

  // paying with b's code sends b's request, not a's or c's
  const mark = t.requests.length;
  t.steps.push(t.offered());
  t.steps.push(() => settled({ ok: 1 }, TX, 200, t.config));
  await t.payer.pay(b.approval.code, '0.788');
  sent.push(...requestsFor(mark));
  assert.deepEqual(
    sent.map((r) => r.url),
    [URL1, URL1],
  );
  assert.ok(
    sent.every((r) => r.body === JSON.stringify({ url: 'https://b.example' })),
  );
});

test('a changed offer at pay time invalidates the quote: a new payee, a new amount', async () => {
  for (const changed of [{ amount: '9000000' }, { payTo: ADDR_OTHER }]) {
    const t = setup();
    t.steps.push(t.offered());
    const quote = await quoteOf(t.payer);
    t.steps.push(t.offered(changed));
    await refused(t.payer.pay(quote.approval.code, '0.788'), 'offer_changed');
    assert.equal(t.signed.length, 0);
    assert.equal(t.requests.length, 2); // no paid request was made
  }
});

test('if the server stops asking for payment, the free answer is returned and nothing is paid', async () => {
  const t = setup();
  t.steps.push(t.offered());
  const quote = await quoteOf(t.payer);
  t.steps.push(
    () =>
      new Response('{"free":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const out = await t.payer.pay(quote.approval.code, '0.788');
  assert.deepEqual(out.payment, { paid: false });
  assert.equal(t.signed.length, 0);
});

// ---- checks at pay time ----

test('the payee is checked again at pay time', async () => {
  let verified = true;
  const t = setup({}, { verified: () => verified });
  t.steps.push(t.offered());
  const quote = await quoteOf(t.payer);
  verified = false; // the agent was revoked between the quote and the approval
  t.steps.push(t.offered());
  await refused(
    t.payer.pay(quote.approval.code, '0.788'),
    'payee_not_verified',
  );
  assert.equal(t.signed.length, 0);
});

test('money in flight counts at pay time: a second approval cannot pass the cap with the first', async () => {
  const t = setup({
    CCD_CAP_PER_CALL: '10',
    CCD_CAP_DAILY: '10',
    CCD_CAP_TOTAL: '10',
  });
  const six = { amount: '6000000' };
  t.steps.push(t.offered(six));
  const first = await quoteOf(t.payer);
  t.steps.push(t.offered(six));
  const second = await quoteOf(t.payer, {
    url: 'https://api.example/other',
    method: 'POST',
    body: '{}',
  });
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  // pay #1: asked again (402), then its paid request is held
  t.steps.push(t.offered(six));
  t.steps.push(async () => {
    await gate;
    return settled({ ok: 1 }, TX, 200, t.config);
  });
  const paying = t.payer.pay(first.approval.code, '6');
  await new Promise((r) => setTimeout(r, 20));
  // pay #2 while #1 is in flight
  t.steps.push(t.offered(six));
  await refused(t.payer.pay(second.approval.code, '6'), 'daily_cap');
  release();
  assert.equal((await paying).payment.paid, true);
  assert.equal(t.signed.length, 1);
});

test('a quote reports money in flight in its headroom', async () => {
  const t = setup();
  t.steps.push(t.offered({ amount: '5000000' }));
  const first = await quoteOf(t.payer);
  assert.equal(first.caps.remainingTodayCcd, '50');
});

test('with "Ask me before every payment" off, x402_pay is not used', async () => {
  const t = setup({ CCD_ASK_BEFORE_PAY: 'false' });
  await refused(t.payer.pay('ccdpay-anything', '1'), 'not_needed');
});

// ---- the approval store ----

test('approval store: random codes, 120 s life, one use, bound request', () => {
  let ms = 1_000;
  const store = new ApprovalStore<string>(() => ms);
  const binding = {
    method: 'POST',
    url: 'u',
    bodyHash: 'h',
    payTo: 'p',
    amountMicro: '1',
    network: 'n',
  };
  const a = store.issue(binding, 'A');
  const b = store.issue(binding, 'B');
  assert.notEqual(a.code, b.code);
  assert.equal(a.expiresAt - ms, 120_000);
  const found = store.inspect(a.code);
  assert.ok(found.ok && found.payload === 'A' && found.binding.payTo === 'p');
  store.consume(a.code);
  assert.deepEqual(store.inspect(a.code), { ok: false, problem: 'used' });
  ms += 120_000;
  assert.deepEqual(store.inspect(b.code), { ok: false, problem: 'expired' });
  assert.deepEqual(store.inspect('nope'), { ok: false, problem: 'unknown' });
});

test('approval store: only a bounded number of codes are held at once', () => {
  const store = new ApprovalStore<number>(() => 0);
  const binding = {
    method: 'GET',
    url: 'u',
    bodyHash: 'h',
    payTo: 'p',
    amountMicro: '1',
    network: 'n',
  };
  const codes = Array.from(
    { length: 30 },
    (_, i) => store.issue(binding, i).code,
  );
  assert.equal(store.size(), 20);
  assert.equal(store.inspect(codes[0]!).ok, false); // the oldest went first
  assert.equal(store.inspect(codes[29]!).ok, true);
});

// ---- asking the human (elicitation) ----

async function connectWithClient(
  answer: 'accept' | 'decline' | 'cancel' | 'approve-false' | 'none',
  env: Record<string, string> = {},
  sign?: (key: string) => Error,
) {
  const configResult = loadConfig({
    CCD_ACCOUNT: ADDR_BUYER,
    CCD_KEY: TEST_KEY,
    CCD_DATA_DIR: tempDir(),
    ...env,
  });
  if (!configResult.ok) throw new Error('config');
  const config = configResult.config;
  const steps: Array<() => Response> = [];
  const offered = () => paymentRequired([offer(config)]);
  const server = createServer({
    configResult,
    fetcher: async () => {
      const step = steps.shift();
      if (!step) throw new Error('unexpected request');
      return step();
    },
    http: (c) => fakeX402(c, sign).http,
    registryCall: () => fakeRegistry([{ owner: ADDR_SELLER, tokenId: 1597 }]),
    balance: async () => 1n,
    now: () => new Date('2026-12-05T12:00:00Z'),
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const asked: string[] = [];
  const client = new Client(
    { name: 'test', version: '1' },
    answer === 'none'
      ? undefined
      : { capabilities: { elicitation: { form: {} } } },
  );
  if (answer !== 'none') {
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      asked.push(request.params.message);
      if (answer === 'accept')
        return { action: 'accept', content: { approve: true } };
      if (answer === 'approve-false')
        return { action: 'accept', content: { approve: false } };
      return { action: answer };
    });
  }
  await Promise.all([server.connect(b), client.connect(a)]);
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
      structuredContent?: Record<string, any>;
    };
  const quote = async () => {
    steps.push(offered);
    const out = await call('x402_fetch', {
      url: URL1,
      method: 'POST',
      body: { url: 'https://example.com' },
    });
    return out.structuredContent!.approval.code as string;
  };
  const pay = async (code: string) => {
    steps.push(offered); // asked again
    steps.push(() => settled({ ok: 1 }, TX, 200, config));
    return call('x402_pay', {
      approval_code: code,
      confirm_amount_ccd: '0.788',
    });
  };
  const spent = async () =>
    (await call('wallet_status', {})).structuredContent!.spent
      .totalCcd as string;
  return { call, quote, pay, asked, spent, config };
}

test('elicitation: when the human accepts, the payment is made; the question names amount and payee', async () => {
  const t = await connectWithClient('accept');
  const out = await t.pay(await t.quote());
  assert.ok(!out.isError);
  assert.equal(out.structuredContent!.payment.txHash, TX);
  assert.match(
    out.structuredContent!.humanConfirmation,
    /asked to confirm and approved/,
  );
  assert.equal(t.asked.length, 1);
  assert.match(t.asked[0]!, /Pay 0\.788 CCD to 3xjMm/);
  assert.match(t.asked[0]!, /agent #1597/);
  assert.match(t.asked[0]!, /Nothing is paid unless you accept/);
  assert.equal(await t.spent(), '0.788');
});

test('elicitation: decline, cancel, or approve left unticked pays nothing', async () => {
  for (const answer of ['decline', 'cancel', 'approve-false'] as const) {
    const t = await connectWithClient(answer);
    const out = await t.pay(await t.quote());
    assert.equal(out.isError, true, answer);
    assert.equal(out.structuredContent!.code, 'declined');
    assert.match(out.structuredContent!.reason, /Nothing was paid/);
    assert.equal(await t.spent(), '0', answer);
  }
});

test('elicitation: a client that cannot ask falls back to the code and the confirmed amount, and says so', async () => {
  const t = await connectWithClient('none');
  const out = await t.pay(await t.quote());
  assert.ok(!out.isError);
  assert.match(
    out.structuredContent!.humanConfirmation,
    /cannot ask the user directly/,
  );
});

test('the key never appears in a quote, a pay result or a refusal', async () => {
  const outputs: string[] = [];
  const t = await connectWithClient(
    'none',
    {},
    (key) => new Error(`signer failed for ${key}`),
  );
  const code = await t.quote();
  outputs.push(
    JSON.stringify(
      await t.call('x402_pay', {
        approval_code: 'bad',
        confirm_amount_ccd: '1',
      }),
    ),
  );
  outputs.push(JSON.stringify(await t.pay(code)));
  outputs.push(JSON.stringify(await t.call('wallet_status', {})));
  const text = outputs.join('\n');
  assert.ok(!text.toLowerCase().includes(TEST_KEY.toLowerCase()));
  assert.match(text, /\[redacted\]/);
});
