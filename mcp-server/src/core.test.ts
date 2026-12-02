import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authorizeAndExecute,
  ensureOffer,
  parseCcd,
  textForError,
  type Config,
} from './core.js';

const config = {
  apiUrl: 'https://staging.sitelenz.online',
  account: 'account',
  key: 'a'.repeat(64),
  grpcHost: 'grpc.testnet.concordium.com',
  grpcPort: 20000,
  grpcTls: true,
  maxPerCall: 400_000_000n,
  maxPerSession: 600_000_000n,
  maxWaitMs: 900_000,
  pollMs: 2500,
  registryUrl: 'https://registry.invalid/mcp',
} satisfies Config;

test('parses CCD caps exactly in atomic units', () => {
  assert.equal(parseCcd('1.234567', 'cap'), 1_234_567n);
  assert.throws(() => parseCcd('0.0000001', 'cap'), /at most 6 decimals/);
});

test('redacts the local signing key from diagnostics', () => {
  const key = 'd'.repeat(64);
  assert.equal(
    textForError(new Error(`failure ${key}`), key),
    'failure [redacted]',
  );
});

test('refuses an offered amount above the per-call cap before payment', () => {
  assert.throws(
    () =>
      ensureOffer(
        [
          {
            scheme: 'exact',
            network: 'ccd:4221332d34e1694168c2a0c0b3fd0f27',
            asset: 'CCD',
            amount: '400000001',
            payTo: 'agent',
            resource: '/v1/analyze/technology',
          } as never,
        ],
        config,
      ),
    /MAX_PER_CALL_CCD/,
  );
});

test('refuses all offers other than native CCD on testnet', () => {
  assert.throws(
    () =>
      ensureOffer(
        [
          {
            scheme: 'exact',
            network: 'ccd:4221332d34e1694168c2a0c0b3fd0f27',
            asset: 'USDR',
            amount: '1',
            payTo: 'agent',
            resource: '/v1/analyze/technology',
          } as never,
        ],
        config,
      ),
    /does not offer exact CCD/,
  );
});

test('trust-check failure refuses before the payment callback can sign', async () => {
  let calls = 0;
  let paymentCallbackCalled = false;
  const badRegistry = async (name: string) => {
    calls++;
    const value =
      name === 'agent_of'
        ? { status: 'Revoked', owner_account: 'owner', agent_wallet: 'wallet' }
        : name === 'check_badge'
          ? { badge_valid: false }
          : { agent_wallet: 'wallet' };
    return { content: [{ type: 'text', text: JSON.stringify(value) }] };
  };
  const offer = {
    scheme: 'exact',
    network: 'ccd:4221332d34e1694168c2a0c0b3fd0f27',
    asset: 'CCD',
    amount: '1000000',
    payTo: 'wallet',
    maxTimeoutSeconds: 60,
    extra: {},
  } as import('@x402/core/types').PaymentRequirements;
  await assert.rejects(
    authorizeAndExecute([offer], config, badRegistry, async () => {
      paymentCallbackCalled = true;
    }),
    /badge is not valid/,
  );
  assert.equal(calls, 3);
  assert.equal(paymentCallbackCalled, false);
});
