import type { AnalyzeJob } from '@prisma/client';

export type ReportSource = Pick<
  AnalyzeJob,
  'result' | 'paymentNetwork' | 'payerIdentityProvider'
>;

/** What the result says about who paid (F5, slim). */
export function payerIdentityStatement(provider: string): string {
  return `paid by an identity-backed Concordium account, identity provider: ${provider}`;
}

/**
 * The report as the result route answers it, without the proof block: the
 * stored result, plus `payerIdentity` for a Concordium payment whose provider
 * was looked up. This exact object is what gets hashed and anchored, so
 * everything in it must be fixed once the job has completed.
 */
export function buildReport(job: ReportSource): Record<string, unknown> {
  const result = job.result as Record<string, unknown>;
  const provider = job.payerIdentityProvider;
  if (!provider || !job.paymentNetwork?.startsWith('ccd:')) return result;
  return {
    ...result,
    payerIdentity: {
      statement: payerIdentityStatement(provider),
      identityProvider: provider,
    },
  };
}
