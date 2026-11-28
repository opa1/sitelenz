import type { FacilitatorClient } from '@x402/core/server';
import type {
  PaymentPayload,
  PaymentRequirements,
  SettleResponse,
  VerifyResponse,
} from '@x402/core/types';

export const SPONSOR_AS_RECIPIENT = 'sponsor_as_recipient';
export const DUPLICATE_SETTLEMENT = 'duplicate_settlement';

/**
 * Two rules `@x402/concordium` 2.24.0 does not enforce, wrapped around the
 * local facilitator. SDK-free on purpose, so Jest tests it directly.
 *
 * 1. Spec rule 9: the sponsor must not be the recipient. The package only
 *    rejects sponsor-as-sender (ledger C15, C16).
 * 2. One settlement at a time per signed transaction. Until a transfer is
 *    finalized, a second request carrying the same signed transaction passes
 *    the package's nonce check; both would submit the same hash and both
 *    report success, giving two jobs for one payment. A sender nonce can only
 *    finalize once, so `sender:nonce` identifies the payment. After
 *    finalization the package's nonce check rejects replays.
 *    The lock is in memory: it assumes ONE API instance.
 */
export function withConcordiumGuards(
  inner: FacilitatorClient,
  sponsorAccount: string,
): FacilitatorClient {
  const inFlight = new Set<string>();

  return {
    getSupported: () => inner.getSupported(),

    verify: (
      payload: PaymentPayload,
      requirements: PaymentRequirements,
    ): Promise<VerifyResponse> => {
      if (requirements.payTo === sponsorAccount) {
        return Promise.resolve({
          isValid: false,
          invalidReason: SPONSOR_AS_RECIPIENT,
        });
      }
      return inner.verify(payload, requirements);
    },

    settle: async (
      payload: PaymentPayload,
      requirements: PaymentRequirements,
    ): Promise<SettleResponse> => {
      const refuse = (errorReason: string): SettleResponse => ({
        success: false,
        errorReason,
        transaction: '',
        network: requirements.network,
      });
      if (requirements.payTo === sponsorAccount) {
        return refuse(SPONSOR_AS_RECIPIENT);
      }
      const key = senderNonceKey(payload);
      // A payload without a readable sender and nonce is left for the
      // package to reject.
      if (key === undefined) return inner.settle(payload, requirements);
      if (inFlight.has(key)) return refuse(DUPLICATE_SETTLEMENT);
      inFlight.add(key);
      try {
        return await inner.settle(payload, requirements);
      } finally {
        inFlight.delete(key);
      }
    },
  };
}

function senderNonceKey(payload: PaymentPayload): string | undefined {
  const header = (
    payload.payload as {
      signedTransaction?: {
        header?: { sender?: unknown; nonce?: unknown };
      };
    }
  )?.signedTransaction?.header;
  const sender = header?.sender;
  const nonce = header?.nonce;
  if (typeof sender !== 'string') return undefined;
  if (typeof nonce !== 'number' && typeof nonce !== 'string') return undefined;
  try {
    // Normalized, so 5 and "5" are the same payment.
    return `${sender}:${BigInt(nonce).toString()}`;
  } catch {
    return undefined;
  }
}
