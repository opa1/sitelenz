import assert from 'node:assert/strict';
import test from 'node:test';
import { Ledger } from './ledger.js';
import { Payer, Refusal, type FetchOutput } from './pay.js';
import { createRegistryCall } from './registry.js';
import {
  ADDR_SELLER,
  algorandOffer,
  fakeX402,
  makeConfig,
  offer,
  paymentRequired,
  settled,
  TX,
  unverifiedPayee,
  verifiedPayee,
} from './testkit.js';

type Step = (url: string, init: RequestInit) => Response | Promise<Response>;

function setup(
  env: Record<string, string> = {},
  opts: { verified?: boolean; sign?: (key: string) => Error } = {},
) {
  const config = makeConfig({ CCD_ASK_BEFORE_PAY: 'false', ...env });
  const ledger = new Ledger(config.dataDir, config.network);
  const { http, signed } = fakeX402(config, opts.sign);
  const steps: Step[] = [];
  const requests: Array<{ url: string; headers: Record<string, string> }> = [];
  const real = new Payer({
    config,
    ledger,
    http,
    fetcher: async (url, init) => {
      requests.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      const step = steps.shift();
      if (!step) throw new Error('unexpected request');
      return step(url, init ?? {});
    },
    checkPayee: async (address) =>
      opts.verified === false
        ? unverifiedPayee(address)
        : verifiedPayee(address),
  });
  // These tests are of direct payment (the setting off): fetch gives a response.
  const payer = {
    fetch: async (input: Parameters<Payer['fetch']>[0]) =>
      (await real.fetch(input)) as FetchOutput,
  };
  return { config, ledger, payer, steps, signed, requests };
}

const URL = 'https://api.example/v1/analyze/technology';
const refused = async (promise: Promise<unknown>, code: string) => {
  await assert.rejects(
    promise,
    (e: unknown) => e instanceof Refusal && e.code === code,
  );
};

test('a free call (not 402) is returned as it is, with no payment', async () => {
  const { payer, steps, signed } = setup();
  steps.push(
    () =>
      new Response('{"hello":"world"}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const out = await payer.fetch({ url: URL });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, { hello: 'world' });
  assert.deepEqual(out.payment, { paid: false });
  assert.equal(signed.length, 0);
});

test('a paid call: signs only the CCD offer, retries with the payment header, records after settlement', async () => {
  const { config, payer, steps, signed, requests, ledger } = setup();
  steps.push(() => paymentRequired([algorandOffer(), offer(config)]));
  steps.push(() =>
    settled({ analyzeJobId: 'sl_aj_1', status: 'queued' }, TX, 200, config),
  );
  const out = await payer.fetch({
    url: URL,
    method: 'POST',
    body: { url: 'https://example.com' },
  });

  assert.equal(signed.length, 1);
  assert.equal(signed[0]?.asset, 'CCD');
  assert.equal(requests.length, 2);
  assert.ok(
    requests[1]?.headers['PAYMENT-SIGNATURE'] ??
      requests[1]?.headers['payment-signature'],
  );
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, { analyzeJobId: 'sl_aj_1', status: 'queued' });
  assert.deepEqual(out.payment, {
    paid: true,
    settled: true,
    txHash: TX,
    explorerUrl: `https://ccdexplorer.io/testnet/transaction/${TX}`,
    amountMicroCcd: '788000',
    amountCcd: '0.788',
    payTo: ADDR_SELLER,
    network: 'testnet',
  });
  assert.deepEqual(ledger.totals(), { today: 788_000n, total: 788_000n });
  assert.equal(ledger.entries()[0]?.status, 'settled');
});

test('a paid call returning 202 is returned unchanged, and counted as unconfirmed', async () => {
  const { config, payer, steps, ledger } = setup();
  const pending = {
    status: 'pending',
    txHash: TX,
    statusToken: 'tok_123',
    jobStatusUrl: '/v1/payments/concordium/x/job',
  };
  steps.push(() => paymentRequired([offer(config)]));
  steps.push(
    () =>
      new Response(JSON.stringify(pending), {
        status: 202,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const out = await payer.fetch({ url: URL, method: 'POST', body: '{}' });
  assert.equal(out.status, 202);
  assert.deepEqual(out.body, pending);
  assert.equal(out.payment.paid && out.payment.settled, false);
  assert.equal(out.payment.paid && out.payment.txHash, TX);
  assert.equal(ledger.totals().total, 788_000n);
  assert.equal(ledger.entries()[0]?.status, 'unconfirmed');
});

test('no CCD offer on the configured network: refused, nothing signed', async () => {
  const { payer, steps, signed } = setup();
  steps.push(() => paymentRequired([algorandOffer()]));
  await refused(payer.fetch({ url: URL }), 'no_ccd_option');
  assert.equal(signed.length, 0);
});

test('network switch: a mainnet setting pays only the mainnet offer, with mainnet links', async () => {
  const { config, payer, steps, signed } = setup({ CCD_NETWORK: 'mainnet' });
  assert.equal(config.explorer, 'https://ccdexplorer.io/mainnet');
  // a testnet-only offer is refused on mainnet
  steps.push(() => paymentRequired([offer(makeConfig())]));
  await refused(payer.fetch({ url: URL }), 'no_ccd_option');
  assert.equal(signed.length, 0);
  steps.push(() => paymentRequired([offer(makeConfig()), offer(config)]));
  steps.push(() => settled({ ok: true }, TX, 200, config));
  const out = await payer.fetch({ url: URL });
  assert.equal(signed[0]?.network, config.networkId);
  assert.equal(
    out.payment.paid && out.payment.explorerUrl,
    `https://ccdexplorer.io/mainnet/transaction/${TX}`,
  );
  assert.equal(out.payment.paid && out.payment.network, 'mainnet');
});

test('only pay verified agents: an unverified payee is refused with the reason, nothing signed', async () => {
  const { config, payer, steps, signed } = setup({}, { verified: false });
  steps.push(() => paymentRequired([offer(config)]));
  await assert.rejects(payer.fetch({ url: URL }), (e: unknown) => {
    assert.ok(e instanceof Refusal);
    assert.equal(e.code, 'payee_not_verified');
    assert.match(e.message, /only pay verified agents/);
    assert.match(e.message, /Not verified: no registered agent/);
    return true;
  });
  assert.equal(signed.length, 0);
});

test('with the setting off, an unverified payee is paid and the response says it was not checked', async () => {
  const { config, payer, steps, signed } = setup(
    { CCD_ONLY_VERIFIED: 'false' },
    { verified: false },
  );
  steps.push(() => paymentRequired([offer(config)]));
  steps.push(() => settled({ ok: 1 }, TX, 200, config));
  const out = await payer.fetch({ url: URL });
  assert.equal(signed.length, 1);
  assert.match((out.payment.paid && out.payment.note) || '', /not checked/);
});

test('caps: per-call, daily and total refuse without signing, with the exact reason', async () => {
  // per call: cap 0.5 CCD, offer 0.788
  let t = setup({ CCD_CAP_PER_CALL: '0.5' });
  t.steps.push(() => paymentRequired([offer(t.config)]));
  await assert.rejects(
    t.payer.fetch({ url: URL }),
    (e: unknown) =>
      e instanceof Refusal &&
      e.code === 'per_call_cap' &&
      /0\.788 CCD, above the per-call cap of 0\.5 CCD/.test(e.message),
  );
  assert.equal(t.signed.length, 0);

  // daily: spent 49.5 of 50
  t = setup({});
  await t.ledger.record({
    txHash: null,
    amountMicro: '49500000',
    payTo: 'p',
    url: 'u',
    status: 'settled',
  });
  t.steps.push(() => paymentRequired([offer(t.config)]));
  await refused(t.payer.fetch({ url: URL }), 'daily_cap');
  assert.equal(t.signed.length, 0);

  // total: old spend (a past UTC day) fills the total cap but not today's
  t = setup({ CCD_CAP_TOTAL: '50' });
  const old = new Ledger(
    t.config.dataDir,
    'testnet',
    () => new Date('2026-01-01T00:00:00Z'),
  );
  await old.record({
    txHash: null,
    amountMicro: '49500000',
    payTo: 'p',
    url: 'u',
    status: 'settled',
  });
  const fresh = new Ledger(t.config.dataDir, 'testnet');
  const payer = new Payer({
    config: t.config,
    ledger: fresh,
    http: fakeX402(t.config).http,
    fetcher: async () => paymentRequired([offer(t.config)]),
    checkPayee: async (a) => verifiedPayee(a),
  });
  await refused(payer.fetch({ url: URL }), 'total_cap');
});

test('two payments at once cannot pass a cap together', async () => {
  const { config, payer, steps } = setup({
    CCD_CAP_PER_CALL: '10',
    CCD_CAP_DAILY: '10',
    CCD_CAP_TOTAL: '10',
  });
  const big = offer(config, { amount: '6000000' });
  // both first requests answer 402; the first payment is slow to finish
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  // request order: first call (402), its paid retry (held), second call (402)
  steps.push(() => paymentRequired([big]));
  steps.push(async () => {
    await gate;
    return settled({ ok: 1 }, TX, 200, config);
  });
  steps.push(() => paymentRequired([big]));
  const first = payer.fetch({ url: URL });
  await new Promise((r) => setTimeout(r, 20));
  const second = payer.fetch({ url: URL });
  await refused(second, 'daily_cap');
  release();
  const done = await first;
  assert.equal(done.payment.paid && done.payment.settled, true);
});

test('a server that rejects the payment: nothing is recorded as spent', async () => {
  const { config, payer, steps, ledger } = setup();
  steps.push(() => paymentRequired([offer(config)]));
  steps.push(
    () =>
      new Response('{"error":"bad payment"}', {
        status: 402,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const out = await payer.fetch({ url: URL });
  assert.equal(out.status, 402);
  assert.equal(out.payment.paid, false);
  assert.equal(ledger.totals().total, 0n);
});

test('a lost answer after paying counts against the caps as unconfirmed', async () => {
  const { config, payer, steps, ledger } = setup();
  steps.push(() => paymentRequired([offer(config)]));
  steps.push(() => {
    throw new Error('socket hang up');
  });
  await assert.rejects(
    payer.fetch({ url: URL }),
    (e: unknown) =>
      e instanceof Refusal &&
      e.code === 'payment_uncertain' &&
      e.paymentMayHaveBeenSent,
  );
  assert.equal(ledger.totals().total, 788_000n);
  assert.equal(ledger.entries()[0]?.status, 'unconfirmed');
});

test('a signing failure sends nothing and records nothing', async () => {
  const { config, payer, steps, ledger, requests } = setup(
    {},
    { sign: () => new Error('node unreachable') },
  );
  steps.push(() => paymentRequired([offer(config)]));
  await refused(payer.fetch({ url: URL }), 'signing_failed');
  assert.equal(requests.length, 1);
  assert.equal(ledger.totals().total, 0n);
});

test('a 402 that is not an x402 offer is returned, not paid', async () => {
  const { payer, steps, signed } = setup();
  steps.push(() => new Response('pay me', { status: 402 }));
  const out = await payer.fetch({ url: URL });
  assert.equal(out.status, 402);
  assert.equal(out.payment.paid, false);
  assert.equal(signed.length, 0);
});

test('a bad offer (no amount, bad payee) is refused', async () => {
  const { config, payer, steps } = setup();
  steps.push(() => paymentRequired([offer(config, { amount: '0' })]));
  await refused(payer.fetch({ url: URL }), 'bad_offer');
  steps.push(() => paymentRequired([offer(config, { payTo: 'nope' })]));
  await refused(payer.fetch({ url: URL }), 'bad_offer');
});

test('requests to private addresses and forged payment headers are refused before anything is sent', async () => {
  const { payer, requests } = setup();
  await refused(
    payer.fetch({ url: 'http://169.254.169.254/latest/meta-data' }),
    'blocked_address',
  );
  await refused(
    payer.fetch({ url: 'http://localhost:8080/' }),
    'blocked_address',
  );
  await refused(
    payer.fetch({ url: URL, headers: { 'PAYMENT-SIGNATURE': 'x' } }),
    'invalid_request',
  );
  await refused(payer.fetch({ url: URL, method: 'TRACE' }), 'invalid_request');
  await refused(
    payer.fetch({ url: URL, method: 'GET', body: 'x' }),
    'invalid_request',
  );
  assert.equal(requests.length, 0);
});

test('network switch: the registry is asked for the configured network', async () => {
  const bodies: Array<{
    params: { name: string; arguments: Record<string, unknown> };
  }> = [];
  const call = createRegistryCall(
    'https://registry.example/mcp',
    'mainnet',
    (async (_url: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(
        'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{}"}]}}\n\n',
      );
    }) as unknown as typeof fetch,
  );
  await call('check_account_badges', { owner_account: ADDR_SELLER });
  assert.equal(bodies[0]?.params.arguments.network, 'mainnet');
  assert.equal(bodies[0]?.params.name, 'check_account_badges');
});
