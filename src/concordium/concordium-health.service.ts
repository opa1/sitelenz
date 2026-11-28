import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config';
import { ConcordiumClientAdapter } from './concordium-client.adapter';

/** How long a balance lookup, successful or not, is reused. */
const CACHE_MS = 30_000;
/** Short, so a slow node never delays /health past the container's 5 s check. */
const LOOKUP_TIMEOUT_MS = 2_000;
const MICRO_CCD_PER_CCD = 1_000_000n;

export interface ConcordiumHealth {
  network: string;
  payTo: string;
  sponsor: string;
  /** Null when the node could not be reached. */
  sponsorBalanceCcd: string | null;
  sponsorLow: boolean | null;
}

/**
 * Concordium part of `/health`. The facilitator does not check the sponsor's
 * balance (ledger C22), so it is surfaced here. Never throws.
 */
@Injectable()
export class ConcordiumHealthService {
  private readonly logger = new Logger(ConcordiumHealthService.name);
  private cached?: { at: number; balance: Promise<bigint | null> };

  constructor(
    private readonly appConfig: AppConfigService,
    private readonly client: ConcordiumClientAdapter,
  ) {}

  async status(): Promise<ConcordiumHealth> {
    const cfg = this.appConfig.concordium;
    const balance = await this.sponsorBalance(cfg.sponsorAccount);
    return {
      network: cfg.network,
      payTo: cfg.sitelenzAccount,
      sponsor: cfg.sponsorAccount,
      sponsorBalanceCcd: balance === null ? null : formatCcd(balance),
      sponsorLow:
        balance === null
          ? null
          : balance < BigInt(cfg.sponsorMinBalanceCcd) * MICRO_CCD_PER_CCD,
    };
  }

  private sponsorBalance(address: string): Promise<bigint | null> {
    const now = Date.now();
    if (!this.cached || now - this.cached.at >= CACHE_MS) {
      this.cached = { at: now, balance: this.lookup(address) };
    }
    return this.cached.balance;
  }

  private async lookup(address: string): Promise<bigint | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.client.getBalanceMicroCcd(address),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('balance lookup timed out')),
            LOOKUP_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (err) {
      this.logger.warn(
        `Sponsor balance unavailable: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

function formatCcd(micro: bigint): string {
  const whole = micro / MICRO_CCD_PER_CCD;
  const fraction = (micro % MICRO_CCD_PER_CCD).toString().padStart(6, '0');
  return `${whole}.${fraction}`;
}
