import { readFileSync } from 'node:fs';
import { AccountAddress, buildBasicAccountSigner } from '@concordium/web-sdk';
import { ExactConcordiumScheme } from '@x402/concordium/exact/client';
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import type { PaymentRequirements } from '@x402/core/types';

import { checkIdentity, type RegistryCall } from './registry.js';
export { BADGE_ADDRESS, TOKEN_ID, checkIdentity, registryMcpCall, type RegistryCall } from './registry.js';

export const NETWORK = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
export const CCD_ASSET = 'CCD';
export type Config = {
  apiUrl: string;
  account: string;
  key: string;
  grpcHost: string;
  grpcPort: number;
  grpcTls: boolean;
  maxPerCall: bigint;
  maxPerSession: bigint;
  maxWaitMs: number;
  pollMs: number;
  registryUrl: string;
};

export function parseCcd(value: string, name: string): bigint {
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) {
    throw new Error(
      `${name} must be a non-negative CCD amount with at most 6 decimals`,
    );
  }
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
}

function boolEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (value.toLowerCase() === 'true') return true;
  if (value.toLowerCase() === 'false') return false;
  throw new Error('CONCORDIUM_GRPC_TLS must be true or false');
}

function readKey(env: NodeJS.ProcessEnv): string {
  const direct = env.CONCORDIUM_KEY ?? env.CONCORDIUM_BUYER_KEY;
  const configured = direct ?? env.CONCORDIUM_KEY_FILE;
  if (!configured) throw new Error('Set CONCORDIUM_KEY or CONCORDIUM_KEY_FILE');
  let key: string;
  if (!direct && env.CONCORDIUM_KEY_FILE) {
    try {
      key = readFileSync(env.CONCORDIUM_KEY_FILE, 'utf8').trim();
    } catch {
      throw new Error('Could not read CONCORDIUM_KEY_FILE');
    }
  } else {
    key = direct!;
    try {
      key = readFileSync(direct!, 'utf8').trim();
    } catch {
      /* direct hex value */
    }
  }
  if (!/^[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error(
      'Concordium key must be 64 hexadecimal characters (value is not shown)',
    );
  }
  return key;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const account = env.CONCORDIUM_ACCOUNT ?? env.CONCORDIUM_BUYER_ACCOUNT;
  if (!account) throw new Error('Set CONCORDIUM_ACCOUNT');
  const maxPerCall = parseCcd(
    env.MAX_PER_CALL_CCD ?? '400',
    'MAX_PER_CALL_CCD',
  );
  const maxPerSession = parseCcd(
    env.MAX_PER_SESSION_CCD ?? '600',
    'MAX_PER_SESSION_CCD',
  );
  if (maxPerCall <= 0n || maxPerSession <= 0n || maxPerCall > maxPerSession) {
    throw new Error(
      'Spend caps must be positive and MAX_PER_CALL_CCD cannot exceed MAX_PER_SESSION_CCD',
    );
  }
  const maxWaitSeconds = Number(env.MAX_WAIT_SECONDS ?? '900');
  const pollMs = Number(env.POLL_INTERVAL_MS ?? '2500');
  if (
    !Number.isInteger(maxWaitSeconds) ||
    maxWaitSeconds < 1 ||
    maxWaitSeconds > 3600
  ) {
    throw new Error('MAX_WAIT_SECONDS must be an integer from 1 to 3600');
  }
  if (!Number.isInteger(pollMs) || pollMs < 250 || pollMs > 30_000) {
    throw new Error('POLL_INTERVAL_MS must be an integer from 250 to 30000');
  }
  const apiUrl = (
    env.SITELENZ_API_URL ?? 'https://staging.sitelenz.online'
  ).replace(/\/+$/, '');
  if (
    !/^https:\/\//i.test(apiUrl) &&
    !/^http:\/\/localhost(?::\d+)?$/i.test(apiUrl)
  ) {
    throw new Error(
      'SITELENZ_API_URL must use HTTPS (HTTP is allowed only for localhost)',
    );
  }
  return {
    apiUrl,
    account,
    key: readKey(env),
    grpcHost: env.CONCORDIUM_GRPC_HOST ?? 'grpc.testnet.concordium.com',
    grpcPort: Number(env.CONCORDIUM_GRPC_PORT ?? '20000'),
    grpcTls: boolEnv(env.CONCORDIUM_GRPC_TLS, true),
    maxPerCall,
    maxPerSession,
    maxWaitMs: maxWaitSeconds * 1000,
    pollMs,
    registryUrl:
      env.CONCORDIUM_REGISTRY_MCP_URL ??
      'https://agent-registry-mcp.concordium.com/mcp',
  };
}

/** Call the payment path only after offer caps and the registry trust checks pass. */
export async function authorizeAndExecute<T>(
  offers: PaymentRequirements[],
  config: Config,
  registryCall: RegistryCall,
  execute: (
    offer: PaymentRequirements,
    identity: Awaited<ReturnType<typeof checkIdentity>>,
  ) => Promise<T>,
): Promise<T> {
  const offer = ensureOffer(offers, config);
  const identity = await checkIdentity(registryCall, offer.payTo);
  return execute(offer, identity);
}

export function ensureOffer(
  requirements: PaymentRequirements[],
  config: Config,
  expectedPayTo?: string,
): PaymentRequirements {
  const ccd = requirements.find(
    (item) =>
      item.network === NETWORK &&
      item.scheme === 'exact' &&
      item.asset === CCD_ASSET,
  );
  if (!ccd)
    throw new Error(
      'Refusing payment: the 402 does not offer exact CCD on Concordium testnet',
    );
  if (!/^\d+$/.test(ccd.amount))
    throw new Error('Refusing payment: malformed CCD amount');
  const amount = BigInt(ccd.amount);
  if (amount > config.maxPerCall)
    throw new Error('Refusing payment: amount exceeds MAX_PER_CALL_CCD');
  if (expectedPayTo && ccd.payTo !== expectedPayTo)
    throw new Error('Refusing payment: payTo changed after the trust check');
  return ccd;
}

export function createPaidFetch(
  config: Config,
  initialOffer: PaymentRequirements,
  spent: { value: bigint },
) {
  const accountAddress = AccountAddress.fromBase58(config.account);
  const grpcUrl = `${config.grpcHost}:${config.grpcPort}`;
  const client = x402Client.fromConfig({
    schemes: [
      {
        network: NETWORK,
        client: new ExactConcordiumScheme(
          { accountAddress, signer: buildBasicAccountSigner(config.key) },
          { grpcUrl, useTls: config.grpcTls },
        ),
      },
    ],
    spendControls: {
      allowedAssets: [
        {
          network: NETWORK,
          asset: CCD_ASSET,
          maxAmountPerPayment: config.maxPerCall.toString(),
        },
      ],
      maxAmountPerPayment: false,
    },
    paymentRequirementsSelector: (_version, requirements) => {
      const selected = ensureOffer(requirements, config, initialOffer.payTo);
      if (
        selected.amount !== initialOffer.amount ||
        selected.payTo !== initialOffer.payTo ||
        selected.asset !== initialOffer.asset ||
        selected.network !== initialOffer.network ||
        selected.scheme !== initialOffer.scheme ||
        selected.maxTimeoutSeconds !== initialOffer.maxTimeoutSeconds ||
        JSON.stringify(selected.extra) !== JSON.stringify(initialOffer.extra)
      ) {
        throw new Error('Refusing payment: the offer changed after preflight');
      }
      const amount = BigInt(selected.amount);
      if (spent.value + amount > config.maxPerSession) {
        throw new Error(
          'Refusing payment: amount exceeds remaining MAX_PER_SESSION_CCD',
        );
      }
      // Reserve before the SDK invokes the signer. Failed/ambiguous attempts
      // keep their reservation so they cannot be retried into a larger spend.
      spent.value += amount;
      return selected;
    },
  });
  return wrapFetchWithPayment(fetch, client);
}

export function textForError(error: unknown, key?: string): string {
  const message = error instanceof Error ? error.message : 'Unknown error';
  return key ? message.split(key).join('[redacted]') : message;
}
