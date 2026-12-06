// Helpers for the tests. Not part of the bundle.
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
} from '@x402/core/http';
import type { PaymentRequirements } from '@x402/core/types';
import { loadConfig, NETWORKS, type Config } from './config.js';
import type { PayeeReport } from './payee.js';
import type { RegistryCall } from './registry.js';
import { createX402Http } from './wallet.js';

/** Real-looking public addresses (50 base58 characters). */
export const ADDR_SELLER = '3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht';
export const ADDR_BUYER = '3kLEaozmQ8jJsjEcghs48qVJ5aSG1ZSw3KgQg8viWsiuaahd2o';
export const ADDR_OTHER = '4HChUCpMkoH4kR8YC53hVXah4m9DuXb6z8YRXR1oneS6ytXeC3';
/**
 * A made-up key: 64 hex characters that belong to no account. Derived rather
 * than written out, so no key-like literal sits in the source.
 */
export const TEST_KEY = createHash('sha256')
  .update('ccd-pay test key: not a real key')
  .digest('hex');
export const TX = 'd'.repeat(64);

export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'ccd-pay-test-'));
}

export function makeConfig(env: Record<string, string> = {}): Config {
  const result = loadConfig({
    CCD_ACCOUNT: ADDR_BUYER,
    CCD_KEY: TEST_KEY,
    CCD_DATA_DIR: tempDir(),
    ...env,
  });
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.config;
}

export function offer(
  config: Config,
  overrides: Partial<PaymentRequirements> = {},
): PaymentRequirements {
  return {
    scheme: 'exact',
    network: config.networkId as `${string}:${string}`,
    asset: 'CCD',
    amount: '788000',
    payTo: ADDR_SELLER,
    maxTimeoutSeconds: 60,
    extra: { feePayer: ADDR_OTHER },
    ...overrides,
  };
}

export function algorandOffer(): PaymentRequirements {
  return {
    scheme: 'exact',
    network: 'algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
    asset: '10458941',
    amount: '2000',
    payTo: 'ALGOPAYTOADDRESS',
    maxTimeoutSeconds: 60,
    extra: {},
  };
}

/** A 402 answer carrying an x402 offer, in the header and the body. */
export function paymentRequired(accepts: PaymentRequirements[]): Response {
  const body = {
    x402Version: 2,
    error: 'Payment required',
    resource: { url: 'https://api.example/v1/analyze/technology' },
    accepts,
  };
  return new Response(JSON.stringify(body), {
    status: 402,
    headers: {
      'content-type': 'application/json',
      'payment-required': encodePaymentRequiredHeader(body),
    },
  });
}

export function settled(
  body: unknown,
  tx = TX,
  status = 200,
  config?: Config,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'payment-response': encodePaymentResponseHeader({
        success: true,
        transaction: tx,
        network: (config?.networkId ?? NETWORKS.testnet.id) as never,
        payer: ADDR_BUYER,
      }),
    },
  });
}

/**
 * The real x402 HTTP client around a scheme that signs nothing: it records
 * the offers it was asked to sign, and can be made to fail.
 */
export function fakeX402(config: Config, fail?: (key: string) => Error) {
  const signed: PaymentRequirements[] = [];
  // The same client the extension uses, with its spend controls; only the
  // signing scheme is replaced.
  const http = createX402Http(config, {
    scheme: 'exact',
    async createPaymentPayload(_version, requirements) {
      signed.push(requirements);
      if (fail) throw fail(config.key);
      return { x402Version: 2, payload: { signed: 'for-test-only' } };
    },
  });
  return { http, signed };
}

export function verifiedPayee(address: string): PayeeReport {
  return {
    address,
    network: 'testnet',
    verified: true,
    outcome: 'verified',
    verdict: 'Verified (test)',
    agents: [],
  };
}

export function unverifiedPayee(address: string): PayeeReport {
  return {
    address,
    network: 'testnet',
    verified: false,
    outcome: 'not_registered',
    verdict: 'Not verified: no registered agent (test).',
    agents: [],
  };
}

/** A registry that answers the three tools from a table of agents. */
export function fakeRegistry(
  agents: Array<{
    owner: string;
    tokenId: number;
    status?: string;
    badgeValid?: boolean;
    wallet?: string;
  }>,
  calls: Array<{ tool: string; args: Record<string, unknown> }> = [],
): RegistryCall {
  const wrap = (value: unknown) => ({
    content: [{ type: 'text', text: JSON.stringify(value) }],
    isError: false,
  });
  return async (tool, args) => {
    calls.push({ tool, args });
    if (tool === 'check_account_badges') {
      const mine = agents.filter((a) => a.owner === args.owner_account);
      return wrap({
        network: args.network,
        account: args.owner_account,
        agent_count: mine.length,
        agents: mine.map((a) => ({
          token_id: a.tokenId,
          on_chain: { owner_account: a.owner, status: a.status ?? 'Active' },
          checks: {
            on_chain_agent_found: true,
            badge_present: a.badgeValid !== false,
          },
          badge_valid: a.badgeValid !== false,
          issues: [],
        })),
      });
    }
    if (tool === 'get_agent_wallet') {
      const agent = agents.find(
        (a) => String(a.tokenId) === String(args.token_id),
      );
      return wrap({ agent_wallet: agent?.wallet ?? agent?.owner ?? null });
    }
    throw new Error(`unexpected tool ${tool}`);
  };
}
