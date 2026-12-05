/** How long verify_report waits for an anchor that is not final yet. */
export const VERIFY_WAIT_MS = 20_000;
const DEFAULT_RETRY_MS = 5_000;
const MIN_RETRY_MS = 1_000;
const JOB_ID = /^sl_aj_[A-Za-z0-9]+$/;

export type VerifyInput = {
  report?: Record<string, unknown>;
  analyzeJobId?: string;
};

/** One call to the SiteLenz API: the status and the parsed JSON body. */
export type Send = (
  path: string,
  init?: RequestInit,
) => Promise<{ status: number; body: unknown }>;

export type VerifyOptions = {
  waitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const asObject = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};

/**
 * An answer that means "not final yet". The current API says so with
 * `status: "pending"`. An API that predates that answered `valid: false` with
 * the single reason `anchor_not_final`; that is still pending, never invalid.
 */
function isUndecided(verdict: Record<string, unknown>): boolean {
  if (verdict.status === 'pending' || verdict.status === 'unavailable') {
    return true;
  }
  const reasons = Array.isArray(verdict.reasons) ? verdict.reasons : [];
  return (
    verdict.status === undefined &&
    verdict.valid === false &&
    reasons.length === 1 &&
    (reasons[0] === 'anchor_not_final' || reasons[0] === 'anchor_pending')
  );
}

function asPending(verdict: Record<string, unknown>): Record<string, unknown> {
  return verdict.status === undefined
    ? { ...verdict, status: 'pending', valid: null }
    : verdict;
}

/**
 * Verifies a report, given either its job id or the report itself. While the
 * anchor is pending it asks again until the anchor is final, for up to
 * `waitMs`; then it returns the pending answer with its transaction hash. A
 * pending anchor is never reported as invalid.
 */
export async function verifyReport(
  input: VerifyInput,
  send: Send,
  options: VerifyOptions = {},
): Promise<Record<string, unknown>> {
  const { report, analyzeJobId } = input;
  if ((report === undefined) === (analyzeJobId === undefined)) {
    throw new Error('Give either analyzeJobId or report, not both');
  }
  if (analyzeJobId !== undefined && !JOB_ID.test(analyzeJobId)) {
    throw new Error('analyzeJobId must look like sl_aj_…');
  }
  const waitMs = options.waitMs ?? VERIFY_WAIT_MS;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const deadline = now() + waitMs;

  const ask = async () => {
    const { status, body } =
      report !== undefined
        ? await send('/v1/proofs/verify', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(report),
          })
        : await send(`/v1/proofs/${encodeURIComponent(analyzeJobId!)}`);
    if (status < 200 || status >= 300) {
      const error = asObject(asObject(body).error);
      throw new Error(
        typeof error.message === 'string'
          ? error.message
          : `SiteLenz API returned HTTP ${status}`,
      );
    }
    return asObject(body);
  };

  let verdict = await ask();
  while (isUndecided(verdict) && now() < deadline) {
    const hint = Number(verdict.retryAfterSeconds);
    const delay = Math.min(
      Math.max(
        Number.isFinite(hint) && hint > 0 ? hint * 1000 : DEFAULT_RETRY_MS,
        MIN_RETRY_MS,
      ),
      DEFAULT_RETRY_MS,
      Math.max(deadline - now(), 0),
    );
    if (delay <= 0) break;
    await sleep(delay);
    verdict = await ask();
  }
  return isUndecided(verdict) ? asPending(verdict) : verdict;
}
