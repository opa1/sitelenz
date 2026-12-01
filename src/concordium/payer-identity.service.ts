import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config';
import { ConcordiumClientAdapter } from './concordium-client.adapter';

export const UNKNOWN_IDENTITY_PROVIDER = 'unknown';
/** The whole lookup: it runs between verify and settle, so it must be short. */
export const IDENTITY_LOOKUP_TIMEOUT_MS = 1_500;
const CACHE_LIMIT = 1_000;
const MAX_NAME_LENGTH = 100;

interface Cached<T> {
  at: number;
  value: T;
}

/**
 * Which identity provider issued the identity behind a paying account. Every
 * Concordium account is tied to one [C62]; testnet identities are not really
 * verified [C63].
 *
 * Never throws and never takes longer than the timeout: a payment must not
 * depend on it. Only successful answers are cached.
 */
@Injectable()
export class PayerIdentityService {
  private readonly logger = new Logger(PayerIdentityService.name);
  private readonly payers = new Map<string, Cached<string>>();
  private providers?: Cached<Map<number, string>>;

  constructor(
    private readonly appConfig: AppConfigService,
    private readonly chain: ConcordiumClientAdapter,
  ) {}

  async identityProviderOf(account: string | undefined): Promise<string> {
    if (!account) return UNKNOWN_IDENTITY_PROVIDER;
    const cached = this.payers.get(account);
    if (cached && this.fresh(cached)) return cached.value;

    let timer: NodeJS.Timeout | undefined;
    try {
      const name = await Promise.race([
        this.lookUp(account),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('identity lookup timed out')),
            IDENTITY_LOOKUP_TIMEOUT_MS,
          );
        }),
      ]);
      this.remember(account, name);
      return name;
    } catch (err) {
      this.logger.warn(
        `Payer identity provider unknown: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      return UNKNOWN_IDENTITY_PROVIDER;
    } finally {
      clearTimeout(timer);
    }
  }

  private async lookUp(account: string): Promise<string> {
    const id = await this.chain.getAccountIdentityProviderId(account);
    if (id === undefined) throw new Error('the account names no provider');
    if (!this.providers || !this.fresh(this.providers)) {
      const names = await this.chain.getIdentityProviderNames();
      this.providers = { at: Date.now(), value: names };
    }
    const name = this.providers.value.get(id)?.trim();
    if (!name) throw new Error(`identity provider ${id} is not listed`);
    return name.slice(0, MAX_NAME_LENGTH);
  }

  private fresh(entry: Cached<unknown>): boolean {
    return (
      Date.now() - entry.at < this.appConfig.identityCacheTtlSeconds * 1000
    );
  }

  private remember(account: string, name: string): void {
    this.payers.delete(account);
    this.payers.set(account, { at: Date.now(), value: name });
    // A Map keeps insertion order: the first key is the oldest.
    if (this.payers.size > CACHE_LIMIT) {
      this.payers.delete(this.payers.keys().next().value as string);
    }
  }
}
