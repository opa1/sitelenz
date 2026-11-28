import { Logger } from '@nestjs/common';
import { announceSubmission } from './submission-context';

/** The part of the package's facilitator signer this wraps. */
export interface SubmittingSigner<Transaction> {
  submitTransaction(signedTransaction: Transaction): Promise<string>;
}

/**
 * Records every sponsored transaction before it is submitted: the hash is
 * computed locally, announced (and persisted) and only then sent. If recording
 * fails nothing is submitted, so no buyer is charged without a trace. Should
 * the node report a different hash, that one is announced too.
 */
export function withSubmissionRecording<
  Transaction,
  Signer extends SubmittingSigner<Transaction>,
>(
  signer: Signer,
  hashOf: (signedTransaction: Transaction) => Promise<string>,
): Signer {
  const logger = new Logger('ConcordiumSubmission');
  return {
    ...signer,
    submitTransaction: async (signedTransaction: Transaction) => {
      const expected = await hashOf(signedTransaction);
      await announceSubmission(expected);
      const submitted = await signer.submitTransaction(signedTransaction);
      if (submitted !== expected) {
        // Must never happen. The first record points at nothing, so record the
        // node's hash as well; otherwise the payment could not be reconciled.
        logger.error(
          `Submitted transaction hash ${submitted} differs from the recorded ${expected}`,
        );
        await announceSubmission(submitted).catch((error: unknown) => {
          logger.error(
            `Could not record ${submitted}: ${error instanceof Error ? error.message : 'unknown error'}`,
          );
        });
      }
      return submitted;
    },
  };
}
