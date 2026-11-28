import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { FacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { encodePaymentSignatureHeader } from '@x402/core/http';
import type {
  PaymentRequired,
  PaymentRequirements,
  SchemeNetworkServer,
} from '@x402/core/types';
import type { AppConfigService } from '../config';
import type { UrlValidatorService } from '../common/utils/url-validator.service';
import type { FacilitatorAdapter } from '../concordium/facilitator.adapter';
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
const CCD = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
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
    >(() =>
      Promise.resolve({
        success: true,
        transaction: 'ccd-tx',
        network: CCD,
        payer: 'ccd-payer',
      }),
    ),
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

async function build(enabled: boolean) {
  const config = configFor(enabled);
  const concordium = fakeConcordium();
  const resourceServer: x402ResourceServer = await createResourceServer(
    config,
    enabled ? concordium.adapter : undefined,
  );
  const urlValidator = {
    validate: jest.fn(() =>
      Promise.resolve({ valid: true, normalizedUrl: 'https://example.com/' }),
    ),
  } as unknown as UrlValidatorService;
  const guard = new X402Guard(
    resourceServer,
    config,
    { getAllAndOverride: () => 'technology' } as unknown as Reflector,
    urlValidator,
  );
  return { guard, concordium: concordium.client };
}

function call(guard: X402Guard, paymentHeader?: string, method = 'POST') {
  const request = {
    method,
    protocol: 'https',
    host: 'api.example.test',
    url: '/v1/analyze/technology',
    body: { url: 'https://example.com' },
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
  encodePaymentSignatureHeader({ x402Version: 2, accepted, payload: {} });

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
        extra: { feePayer: ACCOUNT_B },
      });
      expect(on.resource).toEqual(off.resource);
      expect(on.extensions).toEqual(off.extensions);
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

    it('never settles a Concordium payment sent with GET', async () => {
      const { guard, concordium } = await build(true);
      const { accepts } = await challenge(guard);

      const { result } = call(guard, paymentFor(accepts[1]), 'GET');
      await expect(result).rejects.toBeInstanceOf(X402PaymentRequiredException);
      expect(concordium.verify).not.toHaveBeenCalled();
      expect(concordium.settle).not.toHaveBeenCalled();
    });
  });

  describe('boot checks', () => {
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
