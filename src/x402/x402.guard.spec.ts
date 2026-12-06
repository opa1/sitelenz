import { NotFoundException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { FacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { encodePaymentSignatureHeader } from '@x402/core/http';
import type {
  PaymentRequired,
  PaymentRequirements,
  SchemeNetworkServer,
} from '@x402/core/types';
import type { AppConfigService } from '../config';
import { InvalidUrlException } from '../common/exceptions/invalid-url.exception';
import type { UrlValidatorService } from '../common/utils/url-validator.service';
import type { FacilitatorAdapter } from '../concordium/facilitator.adapter';
import type { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import { announceSubmission } from '../concordium/submission-context';
import type { PayerIdentityService } from '../concordium/payer-identity.service';
import { hashStatusToken } from '../concordium/status-token';
import { ConcordiumPaymentPendingException } from './exceptions/concordium-payment-pending.exception';
import { getPaymentRecord } from './payment-record';
import { createResourceServer } from './x402-resource-server.factory';
import { ALGORAND_TESTNET_NETWORK } from './x402.constants';
import { X402Guard } from './x402.guard';
import { X402PaymentRequiredException } from './exceptions/x402-payment-required.exception';

/**
 * Runs the REAL @x402/core resource server and the real guard. The facilitators
 * and both server schemes are fakes: the Algorand facilitator through `fetch`,
 * the Concordium side through a fake adapter (guardrail 15), and
 * `@x402/avm` through a module mock, because Jest cannot load its ESM
 * dependencies. The real Algorand 402 body is checked against
 * docs/baseline by booting the app.
 */
jest.mock('@x402/avm', () => ({
  ALGORAND_MAINNET_GENESIS_HASH: 'mainnet-genesis',
  ALGORAND_TESTNET_GENESIS_HASH: 'testnet-genesis',
}));
jest.mock('@x402/avm/exact/server', () => ({
  ExactAvmScheme: class {
    scheme = 'exact';
    defaultAssetTransferMethod = 'default';
    paymentFlows = {
      default: { supported: ['authorization'], default: 'authorization' },
    };
    parsePrice = () =>
      Promise.resolve({ amount: '10000', asset: '10458941', extra: {} });
    enhancePaymentRequirements = <T>(requirements: T) =>
      Promise.resolve(requirements);
  },
}));
const CCD = 'ccd:4221332d34e1694168c2a0c0b3fd0f27' as const;
const ACCOUNT_A = 'account-a';
const ACCOUNT_B = 'account-b';

const configFor = (
  concordiumEnabled: boolean,
  overrides: Record<string, unknown> = {},
) =>
  ({
    concordiumEnabled,
    network: 'testnet',
    x402FacilitatorUrl: 'https://facilitator.example.test',
    activeNetworkConfig: {
      payToAddress:
        'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ',
      usdcAssetId: '10458941',
    },
    analyzePrices: { technology: 0.01 },
    concordium: {
      network: CCD,
      sitelenzAccount: ACCOUNT_A,
      sponsorAccount: ACCOUNT_B,
      asset: 'CCD',
      priceUnitsPerUsd: 100_000_000,
      maxTimeoutSeconds: 60,
      minPriceUsd: 0,
      ...overrides,
    },
  }) as unknown as AppConfigService;

/** The fake GoPlausible facilitator, reached through global fetch. */
const algorandCalls: string[] = [];
let algorandSupported = true;
const fakeFetch = (input: unknown): Promise<Response> => {
  const path = new URL(String(input)).pathname;
  algorandCalls.push(path);
  const body =
    path === '/supported'
      ? {
          kinds: algorandSupported
            ? [
                {
                  x402Version: 2,
                  scheme: 'exact',
                  network: ALGORAND_TESTNET_NETWORK,
                },
              ]
            : [],
          extensions: [],
          signers: {},
        }
      : path === '/verify'
        ? { isValid: true, payer: 'algo-payer' }
        : {
            success: true,
            transaction: 'algo-tx',
            network: ALGORAND_TESTNET_NETWORK,
            payer: 'algo-payer',
          };
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
};

function fakeConcordium(feePayer = ACCOUNT_B) {
  const client = {
    getSupported: jest.fn(() =>
      Promise.resolve({
        kinds: [
          {
            x402Version: 2,
            scheme: 'exact',
            network: CCD,
            extra: { feePayer },
          },
        ],
        extensions: [],
        signers: {},
      }),
    ),
    verify: jest.fn<
      ReturnType<FacilitatorClient['verify']>,
      Parameters<FacilitatorClient['verify']>
    >(() => Promise.resolve({ isValid: true, payer: 'ccd-payer' })),
    settle: jest.fn<
      ReturnType<FacilitatorClient['settle']>,
      Parameters<FacilitatorClient['settle']>
    >(async () => {
      // Like the real signer: the hash is announced, then submitted.
      await announceSubmission('ccd-tx');
      return {
        success: true,
        transaction: 'ccd-tx',
        network: CCD,
        payer: 'ccd-payer',
      };
    }),
  };
  const scheme: SchemeNetworkServer = {
    scheme: 'exact',
    defaultAssetTransferMethod: 'default',
    paymentFlows: {
      default: { supported: ['authorization'], default: 'authorization' },
    },
    parsePrice: (price) => {
      const { amount, asset } = price as { amount: string; asset: string };
      return Promise.resolve({ amount, asset, extra: {} });
    },
    enhancePaymentRequirements: (requirements, kind) =>
      Promise.resolve({
        ...requirements,
        extra: { ...requirements.extra, feePayer: kind.extra?.feePayer },
      }),
  };
  const adapter = {
    getFacilitatorClient: () => Promise.resolve(client),
    createServerScheme: () => Promise.resolve(scheme),
  } as unknown as FacilitatorAdapter;
  return { client, adapter };
}

function fakeStore() {
  const recorded = new Map<string, { status: string }>();
  return {
    record: jest.fn((payment: { txHash: string }) => {
      if (recorded.has(payment.txHash)) return Promise.resolve('exists');
      recorded.set(payment.txHash, { status: 'pending' });
      return Promise.resolve('created');
    }),
    find: jest.fn((txHash: string) =>
      Promise.resolve(recorded.get(txHash) ?? null),
    ),
  };
}

async function build(
  enabled: boolean,
  overrides: Record<string, unknown> = {},
) {
  const store = fakeStore();
  const config = configFor(enabled, overrides);
  const concordium = fakeConcordium();
  const resourceServer: x402ResourceServer = await createResourceServer(
    config,
    enabled ? concordium.adapter : undefined,
  );
  const urlValidator = {
    // Anything that is not https://... counts as a bad URL here.
    validate: jest.fn((url: string) =>
      Promise.resolve(
        url.startsWith('https://')
          ? { valid: true, normalizedUrl: 'https://example.com/' }
          : { valid: false, reason: 'Malformed URL' },
      ),
    ),
  } as unknown as UrlValidatorService;
  const identity = {
    identityProviderOf: jest.fn((_account?: string) =>
      Promise.resolve('Test IP'),
    ),
  };
  const guard = new X402Guard(
    resourceServer,
    config,
    { getAllAndOverride: () => 'technology' } as unknown as Reflector,
    urlValidator,
    enabled ? (store as unknown as ConcordiumPaymentStore) : undefined,
    enabled ? (identity as unknown as PayerIdentityService) : undefined,
  );
  return { guard, concordium: concordium.client, store, identity };
}

function call(
  guard: X402Guard,
  paymentHeader?: string,
  method = 'POST',
  body: unknown = { url: 'https://example.com' },
) {
  const request = {
    method,
    protocol: 'https',
    host: 'api.example.test',
    url: '/v1/analyze/technology',
    body,
    headers: paymentHeader ? { 'payment-signature': paymentHeader } : {},
  };
  const reply = { header: jest.fn() };
  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => reply,
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
  return { result: guard.canActivate(context), request: request as never };
}

async function challenge(guard: X402Guard): Promise<PaymentRequired> {
  const error: unknown = await call(guard).result.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(X402PaymentRequiredException);
  return (
    error as X402PaymentRequiredException
  ).getResponse() as PaymentRequired;
}

const paymentFor = (accepted: PaymentRequirements) =>
  encodePaymentSignatureHeader({
    x402Version: 2,
    accepted,
    payload: {
      signedTransaction: {
        header: { sender: 'ccd-payer', nonce: 1, expiry: 2_000_000_000 },
      },
    },
  });

describe('X402Guard with Concordium', () => {
  const realFetch = global.fetch;
  beforeAll(() => {
    global.fetch = fakeFetch;
  });
  afterAll(() => {
    global.fetch = realFetch;
  });
  beforeEach(() => {
    algorandCalls.length = 0;
    algorandSupported = true;
  });

  describe('options', () => {
    it('flag off: offers only the Algorand option', async () => {
      const { guard, concordium } = await build(false);
      const { accepts } = await challenge(guard);
      expect(accepts.map((a) => a.network)).toEqual([ALGORAND_TESTNET_NETWORK]);
      expect(concordium.getSupported).not.toHaveBeenCalled();
    });

    it('flag on: keeps the Algorand option identical and first, adds Concordium', async () => {
      const off = await challenge((await build(false)).guard);
      const on = await challenge((await build(true)).guard);

      expect(on.accepts).toHaveLength(2);
      expect(on.accepts[0]).toEqual(off.accepts[0]);
      expect(on.accepts[1]).toMatchObject({
        scheme: 'exact',
        network: CCD,
        asset: 'CCD',
        amount: '1000000',
        payTo: ACCOUNT_A,
        maxTimeoutSeconds: 60,
        extra: {
          feePayer: ACCOUNT_B,
          priceUsd: '0.01',
          unitsPerUsd: '100000000',
        },
      });
      expect(on.resource).toEqual(off.resource);
      // The merchant listing names Concordium as well; nothing else differs.
      const merchant = (e: unknown) =>
        (e as { 'x402-merchant': { info: { categories: string[] } } })[
          'x402-merchant'
        ].info.categories;
      expect(merchant(off.extensions)).toEqual([
        'api',
        'algorand',
        'x402',
        'website-analysis',
      ]);
      expect(merchant(on.extensions)).toEqual([
        'api',
        'algorand',
        'concordium',
        'x402',
        'website-analysis',
      ]);
      const strip = (e: unknown) => {
        const copy = JSON.parse(JSON.stringify(e)) as {
          'x402-merchant': { info: { categories?: string[] } };
        };
        delete copy['x402-merchant'].info.categories;
        return copy;
      };
      expect(strip(on.extensions)).toEqual(strip(off.extensions));
    });

    it('no field of the Concordium offer names Algorand', async () => {
      const { accepts } = await challenge((await build(true)).guard);
      expect(JSON.stringify(accepts[1])).not.toMatch(/algorand/i);
    });

    it('the offer shows what the amount was worked out from, so a buyer can check it', async () => {
      const { accepts } = await challenge((await build(true)).guard);
      const extra = accepts[1].extra as Record<string, string>;
      // amount = priceUsd x unitsPerUsd
      expect(BigInt(accepts[1].amount)).toBe(
        (BigInt(Math.round(Number(extra.priceUsd) * 100)) *
          BigInt(extra.unitsPerUsd)) /
          100n,
      );
      expect(extra.configuredPriceUsd).toBeUndefined();
    });

    it('a floor that raises the price says what it was raised from', async () => {
      const { accepts } = await challenge(
        (await build(true, { minPriceUsd: 0.02 })).guard,
      );
      expect(accepts[1].extra).toMatchObject({
        priceUsd: '0.02',
        unitsPerUsd: '100000000',
        configuredPriceUsd: '0.01',
      });
      expect(accepts[1].amount).toBe('2000000');
    });
  });

  describe('Concordium price floor', () => {
    it.each([
      ['no floor', 0, '1000000'],
      ['a floor below the catalog price', 0.005, '1000000'],
      ['a floor above the catalog price', 0.02, '2000000'],
    ])('%s: charges the higher of the two', async (_label, floor, amount) => {
      const off = await challenge((await build(false)).guard);
      const { accepts } = await challenge(
        (await build(true, { minPriceUsd: floor })).guard,
      );
      expect(accepts[1].amount).toBe(amount);
      // Algorand is never affected.
      expect(accepts[0]).toEqual(off.accepts[0]);
    });

    it('a payment for the unfloored amount is refused, and nothing is settled', async () => {
      const { guard, concordium } = await build(true, { minPriceUsd: 0.02 });
      const { accepts } = await challenge(guard);
      expect(accepts[1].amount).toBe('2000000');
      const { result } = call(
        guard,
        paymentFor({ ...accepts[1], amount: '1000000' }),
      );
      await expect(result).rejects.toBeDefined();
      expect(concordium.verify).not.toHaveBeenCalled();
      expect(concordium.settle).not.toHaveBeenCalled();
    });
  });

  describe('routing', () => {
    it('sends a Concordium payment to the local facilitator and records the payer', async () => {
      const { guard, concordium } = await build(true);
      const { accepts } = await challenge(guard);
      algorandCalls.length = 0;

      const { result, request } = call(guard, paymentFor(accepts[1]));
      await expect(result).resolves.toBe(true);

      expect(concordium.verify).toHaveBeenCalledTimes(1);
      expect(concordium.settle).toHaveBeenCalledTimes(1);
      expect(concordium.verify.mock.invocationCallOrder[0]).toBeLessThan(
        concordium.settle.mock.invocationCallOrder[0],
      );
      expect(algorandCalls).toEqual([]);
      expect(getPaymentRecord(request)).toEqual({
        paymentNetwork: CCD,
        payerAccount: 'ccd-payer',
        paymentTxHash: 'ccd-tx',
        payerIdentityProvider: 'Test IP',
      });
    });

    it('sends an Algorand payment to the Algorand facilitator and records it too', async () => {
      const { guard, concordium } = await build(true);
      const { accepts } = await challenge(guard);
      algorandCalls.length = 0;

      const { result, request } = call(guard, paymentFor(accepts[0]));
      await expect(result).resolves.toBe(true);

      expect(algorandCalls).toEqual(['/verify', '/settle']);
      expect(concordium.verify).not.toHaveBeenCalled();
      expect(concordium.settle).not.toHaveBeenCalled();
      expect(getPaymentRecord(request)).toEqual({
        paymentNetwork: ALGORAND_TESTNET_NETWORK,
        payerAccount: 'algo-payer',
        paymentTxHash: 'algo-tx',
      });
    });

    it('flag off: records nothing', async () => {
      const { guard } = await build(false);
      const { accepts } = await challenge(guard);
      const { result, request } = call(guard, paymentFor(accepts[0]));
      await expect(result).resolves.toBe(true);
      expect(getPaymentRecord(request)).toBeUndefined();
    });
  });

  describe('refusals', () => {
    it('never settles a payment that fails verification', async () => {
      const { guard, concordium } = await build(true);
      const { accepts } = await challenge(guard);
      concordium.verify.mockResolvedValue({
        isValid: false,
        invalidReason: 'amount_mismatch',
      });

      const { result, request } = call(guard, paymentFor(accepts[1]));
      await expect(result).rejects.toMatchObject({
        response: { error: 'amount_mismatch' },
      });
      expect(concordium.settle).not.toHaveBeenCalled();
      expect(getPaymentRecord(request)).toBeUndefined();
    });

    it.each([
      ['amount', { amount: '1' }],
      ['payTo', { payTo: ACCOUNT_B }],
      ['feePayer', { extra: { feePayer: ACCOUNT_A } }],
    ])(
      'does not reach the facilitator when the accepted %s was altered',
      async (_label, change) => {
        const { guard, concordium } = await build(true);
        const { accepts } = await challenge(guard);

        const { result } = call(
          guard,
          paymentFor({ ...accepts[1], ...change }),
        );
        await expect(result).rejects.toMatchObject({
          response: { error: 'No matching payment requirements' },
        });
        expect(concordium.verify).not.toHaveBeenCalled();
        expect(concordium.settle).not.toHaveBeenCalled();
      },
    );

    it('records nothing when settlement fails', async () => {
      const { guard, concordium } = await build(true);
      const { accepts } = await challenge(guard);
      concordium.settle.mockResolvedValue({
        success: false,
        errorReason: 'finalization_failed',
        transaction: 'ccd-tx',
        network: CCD,
      });

      const { result, request } = call(guard, paymentFor(accepts[1]));
      await expect(result).rejects.toMatchObject({
        response: { error: 'finalization_failed' },
      });
      expect(getPaymentRecord(request)).toBeUndefined();
    });
  });

  describe.each([
    ['Algorand, flag off', false, 0],
    ['Algorand, flag on', true, 0],
    ['Concordium', true, 1],
  ])('never charge then refuse (%s)', (_label, enabled, option) => {
    const arrange = async () => {
      const built = await build(enabled);
      const { accepts } = await challenge(built.guard);
      algorandCalls.length = 0;
      const header = paymentFor(accepts[option]);
      const verified = () =>
        option === 1
          ? built.concordium.verify.mock.calls.length
          : algorandCalls.filter((c) => c === '/verify').length;
      const expectNotSettled = () => {
        expect(algorandCalls).not.toContain('/settle');
        expect(built.concordium.settle).not.toHaveBeenCalled();
        expect(built.store.record).not.toHaveBeenCalled();
      };
      return { ...built, header, verified, expectNotSettled };
    };

    it.each([
      ['a non-https URL', 'http://hooks.example.com/x'],
      ['not a URL', 'nonsense'],
      ['not a string', 42],
    ])(
      'rejects a webhookUrl that is %s without settling',
      async (_case, webhookUrl) => {
        const { guard, header, verified, expectNotSettled } = await arrange();
        const { result, request } = call(guard, header, 'POST', {
          url: 'https://example.com',
          webhookUrl,
        });

        await expect(result).rejects.toMatchObject({
          status: 400,
          response: {
            message: 'Validation failed',
            details: [expect.objectContaining({ field: 'webhookUrl' })],
          },
        });
        expect(verified()).toBe(1);
        expectNotSettled();
        expect(getPaymentRecord(request)).toBeUndefined();
      },
    );

    it.each([
      ['a bad URL', { url: 'ftp://example.com' }],
      ['a missing URL', {}],
      ['no body', undefined],
    ])('rejects %s without settling', async (_case, body) => {
      const { guard, header, expectNotSettled } = await arrange();
      const { result } = call(guard, header, 'POST', body ?? null);
      await expect(result).rejects.toBeInstanceOf(InvalidUrlException);
      expectNotSettled();
    });

    it.each(['GET', 'HEAD'])(
      'answers a paid %s with 404 and does not settle',
      async (method) => {
        const { guard, header, verified, expectNotSettled } = await arrange();
        const { result } = call(guard, header, method);
        await expect(result).rejects.toBeInstanceOf(NotFoundException);
        expect(verified()).toBe(1);
        expectNotSettled();
      },
    );

    it('answers an unpaid invalid request with 402, before validation', async () => {
      const { guard } = await arrange();
      for (const method of ['POST', 'GET']) {
        const { result } = call(guard, undefined, method, { webhookUrl: 'x' });
        await expect(result).rejects.toBeInstanceOf(
          X402PaymentRequiredException,
        );
      }
      expect(algorandCalls).toEqual([]);
    });

    it('answers a bad payment with 402 even when the body is invalid too', async () => {
      const { guard, expectNotSettled } = await arrange();
      const { result } = call(guard, 'not-a-payment', 'POST', {});
      await expect(result).rejects.toBeInstanceOf(X402PaymentRequiredException);
      expectNotSettled();
    });

    it('still settles a valid request', async () => {
      const { guard, header } = await arrange();
      const { result } = call(guard, header, 'POST', {
        url: 'https://example.com',
        webhookUrl: 'https://hooks.example.com/x',
      });
      await expect(result).resolves.toBe(true);
    });
  });

  describe('payer identity', () => {
    const paying = async (option: number) => {
      const built = await build(true);
      const { accepts } = await challenge(built.guard);
      return { ...built, header: paymentFor(accepts[option]) };
    };

    it('is read after verify and before settle', async () => {
      const { guard, concordium, identity, header } = await paying(1);
      await call(guard, header).result;

      expect(identity.identityProviderOf).toHaveBeenCalledWith('ccd-payer');
      const [read] = identity.identityProviderOf.mock.invocationCallOrder;
      expect(concordium.verify.mock.invocationCallOrder[0]).toBeLessThan(read);
      expect(read).toBeLessThan(concordium.settle.mock.invocationCallOrder[0]);
    });

    it('never blocks a payment: a failing lookup records unknown', async () => {
      const { guard, concordium, identity, store, header } = await paying(1);
      identity.identityProviderOf.mockRejectedValue(new Error('node down'));
      const { result, request } = call(guard, header);

      await expect(result).resolves.toBe(true);
      expect(concordium.settle).toHaveBeenCalledTimes(1);
      expect(store.record).toHaveBeenCalledWith(
        expect.objectContaining({ payerIdentityProvider: 'unknown' }),
      );
      expect(getPaymentRecord(request)).toMatchObject({
        payerIdentityProvider: 'unknown',
      });
    });

    it('is not read for an Algorand payment', async () => {
      const { guard, identity, header } = await paying(0);
      await call(guard, header).result;
      expect(identity.identityProviderOf).not.toHaveBeenCalled();
    });

    it('is not read for a payment that fails verification', async () => {
      const { guard, concordium, identity, header } = await paying(1);
      concordium.verify.mockResolvedValue({
        isValid: false,
        invalidReason: 'amount_mismatch',
      });
      await expect(call(guard, header).result).rejects.toBeDefined();
      expect(identity.identityProviderOf).not.toHaveBeenCalled();
    });

    it('is not read for a request that will be refused', async () => {
      const { guard, identity, header } = await paying(1);
      await expect(
        call(guard, header, 'POST', {}).result,
      ).rejects.toBeDefined();
      expect(identity.identityProviderOf).not.toHaveBeenCalled();
    });
  });

  describe('recording and unconfirmed settlements', () => {
    const pay = async () => {
      const built = await build(true);
      const { accepts } = await challenge(built.guard);
      return { ...built, accepts };
    };
    const pendingBody = async (result: Promise<boolean>) => {
      const error: unknown = await result.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConcordiumPaymentPendingException);
      const exception = error as ConcordiumPaymentPendingException;
      expect(exception.getStatus()).toBe(202);
      return exception.getResponse();
    };

    it('records the transaction and offer before it is submitted', async () => {
      const { guard, concordium, store, accepts } = await pay();
      const order: string[] = [];
      store.record.mockImplementation(() => {
        order.push('recorded');
        return Promise.resolve('created');
      });
      concordium.settle.mockImplementation(async () => {
        await announceSubmission('ccd-tx');
        order.push('submitted');
        return { success: true, transaction: 'ccd-tx', network: CCD };
      });

      await call(guard, paymentFor(accepts[1])).result;

      expect(order).toEqual(['recorded', 'submitted']);
      expect(store.record).toHaveBeenCalledWith({
        txHash: 'ccd-tx',
        network: CCD,
        payer: 'ccd-payer',
        endpoint: 'technology',
        url: 'https://example.com/',
        webhookUrl: null,
        offer: accepts[1],
        expiresAt: new Date(2_000_000_000_000),
        statusTokenHash: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
        payerIdentityProvider: 'Test IP',
      });
    });

    it.each([
      [
        'a finalization timeout',
        () =>
          Promise.resolve({
            success: false,
            errorReason: 'finalization_failed: timeout',
            transaction: 'ccd-tx',
            network: CCD,
          }),
      ],
      ['a thrown error', () => Promise.reject(new Error('connection lost'))],
    ])('answers 202 pending, not 402, after %s', async (_label, outcome) => {
      const { guard, concordium, accepts } = await pay();
      concordium.settle.mockImplementation(async () => {
        await announceSubmission('ccd-tx');
        return outcome();
      });

      const { result, request } = call(guard, paymentFor(accepts[1]));
      await expect(pendingBody(result)).resolves.toMatchObject({
        status: 'pending',
        txHash: 'ccd-tx',
        statusUrl: '/v1/payments/concordium/ccd-tx',
      });
      expect(getPaymentRecord(request)).toBeUndefined();
    });

    const timeout = async () => {
      await announceSubmission('ccd-tx');
      return {
        success: false,
        errorReason: 'finalization_failed: timeout',
        transaction: 'ccd-tx',
        network: CCD,
      };
    };
    type Body = Record<string, string | undefined>;

    it('returns a status token once and stores only its hash', async () => {
      const { guard, concordium, store, accepts } = await pay();
      concordium.settle.mockImplementation(timeout);

      const body = (await pendingBody(
        call(guard, paymentFor(accepts[1])).result,
      )) as Body;

      expect(body.statusToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(body.jobStatusUrl).toBe('/v1/payments/concordium/ccd-tx/job');
      expect(body).not.toHaveProperty('analyzeJobId');
      const stored = store.record.mock.calls[0][0] as unknown as Body;
      expect(stored.statusTokenHash).toBe(hashStatusToken(body.statusToken!));
      expect(JSON.stringify(stored)).not.toContain(body.statusToken);
    });

    it('gives each payment request a different token', async () => {
      const tokens: (string | undefined)[] = [];
      for (let i = 0; i < 2; i++) {
        const { guard, concordium, accepts } = await pay();
        concordium.settle.mockImplementation(timeout);
        const body = (await pendingBody(
          call(guard, paymentFor(accepts[1])).result,
        )) as Body;
        tokens.push(body.statusToken);
      }
      expect(tokens[0]).not.toBe(tokens[1]);
    });

    it('gives a repeat of the same payment no token and no job id', async () => {
      const { guard, concordium, store, accepts } = await pay();
      concordium.settle.mockImplementation(timeout);
      await pendingBody(call(guard, paymentFor(accepts[1])).result);
      // The job exists by now; a replay must still learn nothing about it.
      store.find.mockResolvedValue({
        status: 'completed',
        analyzeJobId: 'sl_aj_secret',
      } as never);

      const body = await pendingBody(
        call(guard, paymentFor(accepts[1])).result,
      );

      expect(body).toStrictEqual({
        status: 'completed',
        txHash: 'ccd-tx',
        statusUrl: '/v1/payments/concordium/ccd-tx',
        message:
          'This payment was already submitted. Do not pay again; check statusUrl.',
      });
    });

    it('does not submit when the payment cannot be recorded', async () => {
      const { guard, concordium, store, accepts } = await pay();
      store.record.mockRejectedValue(new Error('database detail'));
      const submit = jest.fn();
      concordium.settle.mockImplementation(async () => {
        try {
          await announceSubmission('ccd-tx');
        } catch (error) {
          // What the package does with a failing submitTransaction.
          return {
            success: false,
            errorReason: `submission_failed: ${(error as Error).message}`,
            transaction: '',
            network: CCD,
          };
        }
        submit();
        return { success: true, transaction: 'ccd-tx', network: CCD };
      });

      await expect(
        call(guard, paymentFor(accepts[1])).result,
      ).rejects.toMatchObject({
        response: { error: 'submission_failed: payment_record_unavailable' },
      });
      expect(submit).not.toHaveBeenCalled();
    });

    it('does not submit a transaction that is already recorded', async () => {
      const { guard, concordium, store, accepts } = await pay();
      await call(guard, paymentFor(accepts[1])).result;
      const submit = jest.fn();
      concordium.settle.mockImplementation(async () => {
        await announceSubmission('ccd-tx');
        submit();
        return { success: true, transaction: 'ccd-tx', network: CCD };
      });

      await expect(
        pendingBody(call(guard, paymentFor(accepts[1])).result),
      ).resolves.toMatchObject({ txHash: 'ccd-tx' });
      expect(submit).not.toHaveBeenCalled();
      expect(store.record).toHaveBeenCalledTimes(2);
    });

    it('records nothing for an Algorand payment', async () => {
      const { guard, store, accepts } = await pay();
      await call(guard, paymentFor(accepts[0])).result;
      expect(store.record).not.toHaveBeenCalled();
    });
  });

  describe('boot checks', () => {
    it('fails when the payment store is not injected', () => {
      expect(
        () =>
          new X402Guard(
            {} as x402ResourceServer,
            configFor(true),
            {} as Reflector,
            {} as UrlValidatorService,
          ),
      ).toThrow(/payment store is not injected/);
    });

    it('fails when no facilitator supports the Algorand network', async () => {
      algorandSupported = false;
      await expect(
        createResourceServer(configFor(true), fakeConcordium().adapter),
      ).rejects.toThrow(/No facilitator supports/);
    });

    it('fails when the Concordium fee payer is not Account B', async () => {
      await expect(
        createResourceServer(
          configFor(true),
          fakeConcordium('someone-else').adapter,
        ),
      ).rejects.toThrow(/not the local sponsor/);
    });

    it('fails when a price cannot be converted', async () => {
      await expect(
        createResourceServer(
          configFor(true, { priceUnitsPerUsd: 0 }),
          fakeConcordium().adapter,
        ),
      ).rejects.toThrow(/positive integer/);
    });
  });
});
