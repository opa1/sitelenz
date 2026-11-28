import { HttpException, HttpStatus } from '@nestjs/common';

export interface ConcordiumPaymentPending {
  status: string;
  txHash: string;
  /** Public: answers with the status only. */
  statusUrl: string;
  /**
   * Present only in the answer to the request that recorded the payment, never
   * to a repeat of it. Send it as `X-Status-Token` to `jobStatusUrl`.
   */
  statusToken?: string;
  jobStatusUrl?: string;
  message: string;
}

/**
 * A payment was submitted (or already recorded) but is not confirmed. Answered
 * with 202, never 402, so a paying client does not sign a second payment. It
 * never carries the job id: the same signed transaction can be replayed by
 * anyone who sees it.
 */
export class ConcordiumPaymentPendingException extends HttpException {
  constructor(body: ConcordiumPaymentPending) {
    super(body, HttpStatus.ACCEPTED);
  }
}
