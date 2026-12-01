import { Injectable, Logger } from '@nestjs/common';
import type { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';
import { AppConfigService } from '../config';
import type {
  ChainTransaction,
  FinalizedBlockInfo,
  FinalizedTransaction,
  SubmittedTransaction,
} from './concordium.types';

/** RegisterData payloads are capped at 256 bytes by the SDK (ledger C59). */
export const REGISTER_DATA_MAX_BYTES = 256;
/** How long a submitted RegisterData stays valid before the node drops it. */
const REGISTER_DATA_EXPIRY_MINUTES = 10;
const DEFAULT_FINALIZATION_TIMEOUT_MS = 60_000;

/**
 * The ONLY place (with facilitator.adapter.ts) that imports
 * `@concordium/web-sdk` (guardrail 15). Everything else depends on this class
 * and Jest mocks it, because Jest 30 cannot load the ESM-only SDK (C34).
 *
 * The SDK is loaded lazily with a dynamic `import()`, so an app running with
 * `CONCORDIUM_ENABLED=false` never loads it (guardrail 2). The gRPC client is
 * created on first use, never at boot. The SDK has no public close method, so
 * the gRPC channel simply lives for the process lifetime.
 *
 * SDK calls used, verified against the installed 12.0.3 type declarations
 * (`node_modules/@concordium/web-sdk/lib/esm/`):
 *  - `ConcordiumGRPCNodeClient(host, port, credentials)`     nodejs/grpc.d.ts
 *  - `getConsensusStatus()`                                   grpc/GRPCClient.d.ts:102
 *  - `getAccountInfo(AccountAddress)` -> `accountAmount`      grpc/GRPCClient.d.ts:84
 *  - `getNextAccountNonce(AccountAddress)`                    grpc/GRPCClient.d.ts:56
 *  - `AccountInfo.accountCredentials[0].value.contents.ipIdentity`
 *      types.d.ts:993, :955 (Versioned, :101), :714
 *  - `getIdentityProviders()` -> `ipIdentity`, `ipDescription.name`
 *      GRPCClient.d.ts:374, types.d.ts:1042
 *  - `Transaction.registerData({ data: DataBlob })`           transactions/Transaction/builder.d.ts:286
 *      `.addMetadata({ sender, nonce, expiry }).build()`      builder.d.ts:42, :157
 *  - `Transaction.signAndFinalize(signable, signer)`          transactions/Transaction/finalized.d.ts:23
 *  - `client.sendTransaction(finalized)`                      grpc/GRPCClient.d.ts:174
 *  - `client.waitForTransactionFinalization(hash, timeoutMs)` grpc/GRPCClient.d.ts:302
 *  - `client.getBlockItemStatus(hash)`                        grpc/GRPCClient.d.ts:94
 *
 * Status: submitRegisterData, waitForFinalization and getTransaction were
 * exercised live on testnet on 2026-11-28 by scripts/registerdata-probe.cjs
 * (tx fe62cb5979bd380503daece37a7526e35535b04ac297a846557137153a4fe8ad).
 *
 * JEST: ALWAYS mock this module (`jest.mock` with a factory). The lazy
 * `import()` fails under Jest without `--experimental-vm-modules`
 * (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG).
 */
@Injectable()
export class ConcordiumClientAdapter {
  private readonly logger = new Logger(ConcordiumClientAdapter.name);
  private clientPromise?: Promise<ConcordiumGRPCNodeClient>;

  constructor(private readonly appConfig: AppConfigService) {}

  /** Latest finalized block and the genesis hash of the connected node. */
  async getLatestFinalizedBlock(): Promise<FinalizedBlockInfo> {
    const client = await this.client();
    const status = await client.getConsensusStatus();
    return {
      hash: String(status.lastFinalizedBlock),
      height: status.lastFinalizedBlockHeight,
      genesisHash: String(status.genesisBlock),
    };
  }

  /** CCD balance of an account in microCCD. Throws if the account is unknown. */
  async getBalanceMicroCcd(address: string): Promise<bigint> {
    const sdk = await this.sdk();
    const client = await this.client();
    const info = await client.getAccountInfo(
      sdk.AccountAddress.fromBase58(address),
    );
    return info.accountAmount.microCcdAmount;
  }

  /**
   * The identity provider id of the account's first credential (index 0, which
   * every account has). Only the id is read: never the credential's attributes.
   */
  async getAccountIdentityProviderId(
    address: string,
  ): Promise<number | undefined> {
    const sdk = await this.sdk();
    const client = await this.client();
    const info = await client.getAccountInfo(
      sdk.AccountAddress.fromBase58(address),
    );
    // `value` and `contents` can be unknown to an older SDK.
    const credential = info.accountCredentials[0]?.value as
      { contents?: { ipIdentity?: number } } | null | undefined;
    return credential?.contents?.ipIdentity;
  }

  /** Names of the identity providers registered on chain, by id. */
  async getIdentityProviderNames(): Promise<Map<number, string>> {
    const client = await this.client();
    const names = new Map<number, string>();
    for await (const provider of client.getIdentityProviders()) {
      names.set(provider.ipIdentity, provider.ipDescription.name);
    }
    return names;
  }

  /**
   * Builds, signs (with Account A) and submits a RegisterData transaction whose
   * payload is `text` (UTF-8). Returns as soon as the node accepts it; call
   * {@link waitForFinalization} to wait. Account A pays the fee (C61).
   */
  async submitRegisterData(text: string): Promise<SubmittedTransaction> {
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.byteLength >= REGISTER_DATA_MAX_BYTES) {
      throw new Error(
        `RegisterData payload is ${bytes.byteLength} bytes; the limit is ${REGISTER_DATA_MAX_BYTES}`,
      );
    }
    const cfg = this.appConfig.concordium;
    const sdk = await this.sdk();
    const client = await this.client();

    const sender = sdk.AccountAddress.fromBase58(cfg.sitelenzAccount);
    const { nonce } = await client.getNextAccountNonce(sender);
    // DataBlob takes an ArrayBuffer; copy so a pooled Buffer is never shared.
    const data = new sdk.DataBlob(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    const signable = sdk.Transaction.registerData({ data })
      .addMetadata({
        sender,
        nonce,
        expiry: sdk.TransactionExpiry.futureMinutes(
          REGISTER_DATA_EXPIRY_MINUTES,
        ),
      })
      .build();
    // The key is read from config here and goes straight into the SDK signer;
    // it is never logged or returned.
    const signer = sdk.buildBasicAccountSigner(cfg.sitelenzKey);
    const finalized = await sdk.Transaction.signAndFinalize(signable, signer);
    const hash = await client.sendTransaction(finalized);
    return { txHash: String(hash) };
  }

  /** Resolves once the transaction is finalized, or throws on timeout. */
  async waitForFinalization(
    txHash: string,
    timeoutMs: number = DEFAULT_FINALIZATION_TIMEOUT_MS,
  ): Promise<FinalizedTransaction> {
    const sdk = await this.sdk();
    const client = await this.client();
    const outcome = await client.waitForTransactionFinalization(
      sdk.TransactionHash.fromHexString(txHash),
      timeoutMs,
    );
    const summary = outcome.summary as {
      sender?: { toString(): string };
    } | null;
    return {
      txHash,
      blockHash: String(outcome.blockHash),
      sender: summary?.sender ? summary.sender.toString() : undefined,
    };
  }

  /**
   * Reads a transaction back by hash. Returns `undefined` when the node does
   * not know the hash. Used by the verification flow in P4.
   *
   * `registeredDataHex` is the RAW hex of the registered bytes, with no length
   * prefix (measured on testnet, 2026-11-28). `DataBlob.toJSON()`/`fromJSON()`
   * use a 2-byte length prefix, so do not decode it with those.
   */
  async getTransaction(txHash: string): Promise<ChainTransaction | undefined> {
    const sdk = await this.sdk();
    const client = await this.client();
    let status: Awaited<
      ReturnType<ConcordiumGRPCNodeClient['getBlockItemStatus']>
    >;
    try {
      status = await client.getBlockItemStatus(
        sdk.TransactionHash.fromHexString(txHash),
      );
    } catch (err) {
      // The SDK throws a gRPC NOT_FOUND for unknown hashes.
      if (isNotFound(err)) return undefined;
      throw err;
    }
    if (status.status === sdk.TransactionStatusEnum.Received) {
      return { txHash, status: 'received' };
    }
    const outcome =
      status.status === sdk.TransactionStatusEnum.Finalized
        ? status.outcome
        : status.outcomes[0];
    const summary = outcome?.summary as
      | {
          type?: string;
          transactionType?: string;
          sender?: { toString(): string };
          dataRegistered?: { data?: string };
          transfer?: {
            to?: { toString(): string };
            amount?: { microCcdAmount: bigint };
          };
        }
      | null
      | undefined;
    return {
      txHash,
      status:
        status.status === sdk.TransactionStatusEnum.Finalized
          ? 'finalized'
          : 'committed',
      blockHash: outcome ? String(outcome.blockHash) : undefined,
      sender: summary?.sender?.toString(),
      transactionType: summary?.transactionType,
      registeredDataHex: summary?.dataRegistered?.data,
      transfer:
        summary?.transfer?.to && summary.transfer.amount
          ? {
              to: summary.transfer.to.toString(),
              amountMicroCcd: String(summary.transfer.amount.microCcdAmount),
            }
          : undefined,
    };
  }

  // ---- lazy SDK access -----------------------------------------------------

  private sdk(): Promise<typeof import('@concordium/web-sdk')> {
    return import('@concordium/web-sdk');
  }

  private client(): Promise<ConcordiumGRPCNodeClient> {
    if (!this.appConfig.concordiumEnabled) {
      throw new Error(
        'Concordium is disabled (CONCORDIUM_ENABLED is not true)',
      );
    }
    this.clientPromise ??= this.connect().catch((err) => {
      // Do not cache a failed connection attempt.
      this.clientPromise = undefined;
      throw err;
    });
    return this.clientPromise;
  }

  private async connect(): Promise<ConcordiumGRPCNodeClient> {
    const { grpcHost, grpcPort, grpcTls } = this.appConfig.concordium;
    const nodejs = await import('@concordium/web-sdk/nodejs');
    const creds = grpcTls
      ? nodejs.credentials.createSsl()
      : nodejs.credentials.createInsecure();
    this.logger.log(`Connecting to Concordium node ${grpcHost}:${grpcPort}`);
    return new nodejs.ConcordiumGRPCNodeClient(grpcHost, grpcPort, creds);
  }
}

function isNotFound(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  const message = err instanceof Error ? err.message : '';
  // grpc-js status 5 is NOT_FOUND.
  return code === 5 || /not[ _]found/i.test(message);
}
