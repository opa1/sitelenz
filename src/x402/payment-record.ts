import type { FastifyRequest } from 'fastify';

/** How a request was paid, as reported by the facilitator. */
export interface PaymentRecord {
  paymentNetwork: string;
  payerAccount: string | null;
  paymentTxHash: string | null;
  /** Concordium payments only: the provider's name, or 'unknown'. */
  payerIdentityProvider?: string;
}

// X402Guard stashes this after a successful settlement; the route handler
// (BaseAnalyzeController.createJob) persists it with the job. A symbol key
// keeps it off the wire, like the validated URL.
const PAYMENT_RECORD = Symbol('paymentRecord');

type RequestWithPaymentRecord = FastifyRequest & {
  [PAYMENT_RECORD]?: PaymentRecord;
};

export function setPaymentRecord(
  request: FastifyRequest,
  record: PaymentRecord,
): void {
  (request as RequestWithPaymentRecord)[PAYMENT_RECORD] = record;
}

export function getPaymentRecord(
  request: FastifyRequest,
): PaymentRecord | undefined {
  return (request as RequestWithPaymentRecord)[PAYMENT_RECORD];
}
