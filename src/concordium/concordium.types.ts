/**
 * SDK-free types shared by the Concordium adapters and their callers.
 *
 * Nothing in this file may import `@concordium/web-sdk` or `@x402/concordium`
 * (guardrail 15): only the two adapter files do, so Jest can load everything
 * else without touching the ESM-only SDK (ledger C34).
 */

/** Latest finalized block of the node the adapter is connected to. */
export interface FinalizedBlockInfo {
  /** Block hash, lowercase hex. */
  hash: string;
  height: bigint;
  /** Genesis block hash, lowercase hex. */
  genesisHash: string;
}

export type ChainTransactionStatus = 'received' | 'committed' | 'finalized';

/**
 * A transaction read back from the chain by hash. Only the fields the
 * proof-verification flow needs. `registeredData` is set for RegisterData
 * transactions only.
 */
export interface ChainTransaction {
  txHash: string;
  status: ChainTransactionStatus;
  /** Sender account address (base58). Absent until the tx is in a block. */
  sender?: string;
  /** Block the transaction is in. Absent while only received. */
  blockHash?: string;
  /** Transaction kind, e.g. `registerData`. */
  transactionType?: string;
  /** Raw registered bytes as hex (RegisterData only). */
  registeredDataHex?: string;
  /** Present for a successful CCD transfer. */
  transfer?: { to: string; amountMicroCcd: string };
}

export interface SubmittedTransaction {
  /** Transaction hash, lowercase hex. */
  txHash: string;
}

export interface FinalizedTransaction {
  txHash: string;
  blockHash: string;
  sender?: string;
}

/** Result of a call to the hosted Agent Registry MCP, parsed from its JSON text. */
export type RegistryResult = Record<string, unknown>;
