import { HttpException, HttpStatus } from '@nestjs/common';

export interface ConcordiumPaymentPending {
  status: string;
  txHash: string;
  statusUrl: string;
  analyzeJobId: string | null;
  message: string;
}

/**
 * A payment was submitted (or already recorded) but is not confirmed. Answered
 * with 202, never 402, so a paying client does not sign a second payment.
 */
export class ConcordiumPaymentPendingException extends HttpException {
  constructor(body: ConcordiumPaymentPending) {
    super(body, HttpStatus.ACCEPTED);
  }
}
