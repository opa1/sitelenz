import { createHash, randomBytes } from 'node:crypto';

/** How long a quote's approval code can be used. */
export const APPROVAL_TTL_MS = 120_000;
const MAX_OUTSTANDING = 20;

/** What an approval code is tied to. Nothing else can be paid with it. */
export type Binding = {
  method: string;
  url: string;
  bodyHash: string;
  payTo: string;
  amountMicro: string;
  network: string;
};

export const sha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

type Entry<T> = {
  binding: Binding;
  payload: T;
  expiresAt: number;
  used: boolean;
};

export type ApprovalProblem = 'unknown' | 'expired' | 'used';

/**
 * One-time approval codes, held in memory only. A code is random, expires
 * after 120 seconds, works once, and carries the request it was issued for,
 * so the payment is for exactly that request and amount.
 */
export class ApprovalStore<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly random: (bytes: number) => Buffer = randomBytes,
  ) {}

  issue(binding: Binding, payload: T): { code: string; expiresAt: number } {
    this.purge();
    // A cap on outstanding codes: the oldest go first.
    while (this.entries.size >= MAX_OUTSTANDING) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    const code = `ccdpay-${this.random(15).toString('base64url')}`;
    const expiresAt = this.now() + APPROVAL_TTL_MS;
    this.entries.set(code, { binding, payload, expiresAt, used: false });
    return { code, expiresAt };
  }

  /** Looks a code up without using it. */
  inspect(
    code: string,
  ):
    | { ok: true; binding: Binding; payload: T }
    | { ok: false; problem: ApprovalProblem } {
    const entry = this.entries.get(code);
    if (!entry) return { ok: false, problem: 'unknown' };
    if (entry.used) return { ok: false, problem: 'used' };
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(code);
      return { ok: false, problem: 'expired' };
    }
    return { ok: true, binding: entry.binding, payload: entry.payload };
  }

  /** Uses a code. After this, the same code is refused. */
  consume(code: string): void {
    const entry = this.entries.get(code);
    if (entry) entry.used = true;
  }

  size(): number {
    this.purge();
    return this.entries.size;
  }

  private purge(): void {
    const now = this.now();
    for (const [code, entry] of this.entries) {
      // Used codes are kept until they expire, so "already used" can be said.
      if (now >= entry.expiresAt) this.entries.delete(code);
    }
  }
}
