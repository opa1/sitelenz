import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';

export type LedgerEntry = {
  at: string;
  /** The payment transaction, when known. */
  txHash: string | null;
  amountMicro: string;
  payTo: string;
  url: string;
  /**
   * `settled`: the server confirmed the payment. `unconfirmed`: a payment was
   * sent but its outcome is unknown. Both count against every cap, because the
   * money may have moved.
   */
  status: 'settled' | 'unconfirmed';
};

type LedgerFile = {
  version: 1;
  network: string;
  startedAt: string;
  entries: LedgerEntry[];
};

export type Totals = { today: bigint; total: bigint };

/** UTC calendar day of a time, as YYYY-MM-DD. */
export const utcDay = (time: Date | string): string =>
  new Date(time).toISOString().slice(0, 10);

/**
 * The record of what has been spent, one file per network, in the user's data
 * folder. Writes are atomic (a temporary file, flushed, then renamed over the
 * old one), so a crash leaves the old file or the new one, never half of one.
 * A file that cannot be read is an error, never an empty ledger: starting
 * again at zero would reset the caps.
 */
export class Ledger {
  readonly file: string;
  private data: LedgerFile;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    dataDir: string,
    private readonly network: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    mkdirSync(dataDir, { recursive: true });
    this.file = join(dataDir, `ledger-${network}.json`);
    this.data = this.read();
  }

  private read(): LedgerFile {
    if (!existsSync(this.file)) {
      return {
        version: 1,
        network: this.network,
        startedAt: this.now().toISOString(),
        entries: [],
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      throw new Error(
        `The spending ledger ${this.file} cannot be read. Payments are refused until it is fixed or removed (removing it resets the caps).`,
      );
    }
    const file = parsed as Partial<LedgerFile> | null;
    if (
      !file ||
      file.version !== 1 ||
      file.network !== this.network ||
      !Array.isArray(file.entries) ||
      typeof file.startedAt !== 'string'
    ) {
      throw new Error(
        `The spending ledger ${this.file} is not a ledger for ${this.network}. Payments are refused until it is fixed or removed (removing it resets the caps).`,
      );
    }
    return file as LedgerFile;
  }

  get startedAt(): string {
    return this.data.startedAt;
  }

  /** Spent today (UTC) and since the ledger began, in micro-CCD. */
  totals(): Totals {
    const today = utcDay(this.now());
    let todayTotal = 0n;
    let total = 0n;
    for (const entry of this.data.entries) {
      const amount = BigInt(entry.amountMicro);
      total += amount;
      if (utcDay(entry.at) === today) todayTotal += amount;
    }
    return { today: todayTotal, total };
  }

  entries(): readonly LedgerEntry[] {
    return this.data.entries;
  }

  /** Appends an entry and writes the file. Resolves once it is on disk. */
  record(entry: Omit<LedgerEntry, 'at'>): Promise<void> {
    // One write at a time, in order; each builds on the one before it.
    const run = this.writing.then(() => {
      const next: LedgerFile = {
        ...this.data,
        entries: [
          ...this.data.entries,
          { at: this.now().toISOString(), ...entry },
        ],
      };
      this.writeAtomic(next);
      this.data = next;
    });
    // A failed write must not block the ones after it.
    this.writing = run.catch(() => undefined);
    return run;
  }

  private writeAtomic(content: LedgerFile): void {
    const temporary = `${this.file}.${process.pid}.tmp`;
    const fd = openSync(temporary, 'w', 0o600);
    try {
      writeSync(fd, JSON.stringify(content, null, 2));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      renameSync(temporary, this.file);
    } catch (error) {
      try {
        unlinkSync(temporary);
      } catch {
        // nothing to clean up
      }
      throw error;
    }
  }
}
