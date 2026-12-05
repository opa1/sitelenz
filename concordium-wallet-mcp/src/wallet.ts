import { AccountAddress, buildBasicAccountSigner } from '@concordium/web-sdk';
import {
  ConcordiumGRPCNodeClient,
  credentials,
} from '@concordium/web-sdk/nodejs';
import { ExactConcordiumScheme } from '@x402/concordium/exact/client';
import { x402Client, x402HTTPClient } from '@x402/fetch';
import { CCD_ASSET, type Config } from './config.js';
import type { SchemeNetworkClient } from '@x402/core/types';
import type { X402Http } from './pay.js';

/**
 * The x402 client that signs payments, with the key held only here. The
 * spend controls are a second line behind the caps checked before signing:
 * only CCD on the configured network, and never more than the per-call cap.
 */
export function createX402Http(
  config: Config,
  /** Only tests pass one: a scheme that signs nothing. */
  scheme?: SchemeNetworkClient,
): X402Http {
  const client = x402Client.fromConfig({
    schemes: [
      {
        network: config.networkId as `${string}:${string}`,
        client:
          scheme ??
          new ExactConcordiumScheme(
            {
              accountAddress: AccountAddress.fromBase58(config.account),
              signer: buildBasicAccountSigner(config.key),
            },
            {
              grpcUrl: `${config.grpcHost}:${config.grpcPort}`,
              useTls: config.grpcTls,
            },
          ),
      },
    ],
    spendControls: {
      allowedAssets: [
        {
          network: config.networkId as `${string}:${string}`,
          asset: CCD_ASSET,
          maxAmountPerPayment: config.perCall.toString(),
        },
      ],
      maxAmountPerPayment: false,
    },
  });
  return new x402HTTPClient(client);
}

/** The account's balance in micro-CCD, or null when the node cannot be reached. */
export async function readBalance(config: Config): Promise<bigint | null> {
  const creds = config.grpcTls
    ? credentials.createSsl()
    : credentials.createInsecure();
  const node = new ConcordiumGRPCNodeClient(
    config.grpcHost,
    config.grpcPort,
    creds,
    { timeout: 15_000 },
  );
  try {
    const info = await node.getAccountInfo(
      AccountAddress.fromBase58(config.account),
    );
    return info.accountAmount.microCcdAmount;
  } catch {
    return null;
  }
}
