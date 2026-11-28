import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { FacilitatorClient } from '@x402/core/server';
import type {
  Network,
  PaymentPayload,
  PaymentRequirements,
  SchemeNetworkServer,
  SettleResponse,
  SupportedResponse,
  VerifyResponse,
} from '@x402/core/types';
import { AppConfigService } from '../config';
import { withConcordiumGuards } from './facilitator-guards';
import { withSubmissionRecording } from './recording-signer';

const FINALIZATION_TIMEOUT_MS = 60_000;
/** The package caps expiry at min(this, maxTimeoutSeconds) (ledger C20). */
const MAX_EXPIRY_OFFSET_SECONDS = 600;

type SignedTransactionJson = Parameters<
  typeof import('@concordium/web-sdk/transactions').Transaction.signableFromJSON
>[0];

/**
 * The hash the signed transaction will have on chain, computed locally: SHA-256
 * of the serialized BLOCK ITEM (kind byte included).
 *
 * Do NOT use the SDK's `Transaction.getAccountTransactionHash`: for V1
 * transactions in 12.0.3 it leaves out the block item kind byte, so its result
 * is not the on-chain hash (measured on testnet, tx 11b57936...).
 */
async function transactionHash(signed: SignedTransactionJson): Promise<string> {
  const { Transaction } = await import('@concordium/web-sdk/transactions');
  const finalized = Transaction.finalize(Transaction.signableFromJSON(signed));
  return createHash('sha256')
    .update(Transaction.serializeBlockItem(finalized))
    .digest('hex');
}

/**
 * Runs the Concordium x402 facilitator inside SiteLenz (decision D4, C36) with
 * Account B as the fee sponsor, and exposes it as an x402 `FacilitatorClient`
 * so `x402ResourceServer` can take it beside the Algorand HTTP client (C35).
 *
 * With `CONCORDIUM_ENABLED=false` nothing here runs and the SDK is never
 * loaded: the client is built on first use, through dynamic `import()`.
 * One of the only two files allowed to import `@concordium/web-sdk` or
 * `@x402/concordium` facilitator code (guardrail 15); Jest mocks it (C34).
 *
 * Package calls used, verified against the installed 2.24.0 declarations
 * (`node_modules/@x402/concordium/dist/cjs/`):
 *  - `toConcordiumFacilitatorSigner(address, privateKeyHex, {host,port,useTls,network})`
 *      index.d.ts / signer-*.d.ts:185
 *  - `new ExactConcordiumScheme({ signer, requireFinalization, finalizationTimeoutMs, maxExpiryOffsetSeconds })`
 *      exact/facilitator/index.d.ts
 *  - `new x402Facilitator().register(network, scheme)`            @x402/core/facilitator
 *  - `x402Facilitator.getSupported()` is synchronous, so it is wrapped in a
 *    Promise to satisfy `FacilitatorClient.getSupported()`.
 *
 * Wired into the resource server by `x402-resource-server.factory.ts` (P2).
 * `withConcordiumGuards` adds the two rules the package does not enforce.
 *
 * JEST: ALWAYS mock this module (`jest.mock` with a factory). The lazy
 * `import()` fails under Jest without `--experimental-vm-modules`
 * (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG).
 */
@Injectable()
export class FacilitatorAdapter {
  private readonly logger = new Logger(FacilitatorAdapter.name);
  private clientPromise?: Promise<FacilitatorClient>;

  constructor(private readonly appConfig: AppConfigService) {}

  /** The local Concordium facilitator as an x402 FacilitatorClient. */
  getFacilitatorClient(): Promise<FacilitatorClient> {
    if (!this.appConfig.concordiumEnabled) {
      throw new Error(
        'Concordium is disabled (CONCORDIUM_ENABLED is not true)',
      );
    }
    this.clientPromise ??= this.build().catch((err) => {
      // Do not cache a failed build.
      this.clientPromise = undefined;
      throw err;
    });
    return this.clientPromise;
  }

  private async build(): Promise<FacilitatorClient> {
    const cfg = this.appConfig.concordium;
    const network = cfg.network as Network;

    const { toConcordiumFacilitatorSigner } = await import('@x402/concordium');
    const { ExactConcordiumScheme } =
      await import('@x402/concordium/exact/facilitator');
    const { x402Facilitator } = await import('@x402/core/facilitator');

    // Account B signs as sponsor. The key goes straight into the signer and is
    // never logged or returned.
    const signer = toConcordiumFacilitatorSigner(
      cfg.sponsorAccount,
      cfg.sponsorKey,
      {
        host: cfg.grpcHost,
        port: cfg.grpcPort,
        useTls: cfg.grpcTls,
        network,
      },
    );
    const scheme = new ExactConcordiumScheme({
      // Every transaction is recorded before it is submitted.
      signer: withSubmissionRecording(signer, transactionHash),
      requireFinalization: true,
      // The override is validated as testnet-only in src/config.
      finalizationTimeoutMs:
        cfg.finalizationTimeoutMs ?? FINALIZATION_TIMEOUT_MS,
      maxExpiryOffsetSeconds: Math.min(
        MAX_EXPIRY_OFFSET_SECONDS,
        cfg.maxTimeoutSeconds,
      ),
    });
    const facilitator = new x402Facilitator().register(network, scheme);
    if (cfg.finalizationTimeoutMs !== undefined) {
      this.logger.warn(
        `TEST OVERRIDE: finalization timeout is ${cfg.finalizationTimeoutMs} ms`,
      );
    }
    this.logger.log(`Concordium facilitator ready for ${network}`);

    const local: FacilitatorClient = {
      verify: (
        payload: PaymentPayload,
        requirements: PaymentRequirements,
      ): Promise<VerifyResponse> => facilitator.verify(payload, requirements),
      settle: (
        payload: PaymentPayload,
        requirements: PaymentRequirements,
      ): Promise<SettleResponse> => facilitator.settle(payload, requirements),
      getSupported: (): Promise<SupportedResponse> =>
        Promise.resolve(facilitator.getSupported() as SupportedResponse),
    };
    return withConcordiumGuards(local, cfg.sponsorAccount);
  }

  /**
   * The resource-server side of the scheme: it prices the Concordium option and
   * copies the facilitator's `feePayer` into the requirements (C14). It lives
   * here so only this adapter imports `@x402/concordium`.
   */
  async createServerScheme(): Promise<SchemeNetworkServer> {
    const { ExactConcordiumScheme } =
      await import('@x402/concordium/exact/server');
    return new ExactConcordiumScheme();
  }
}
