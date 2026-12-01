import type { AppConfigService } from '../config';
import type { ConcordiumClientAdapter } from './concordium-client.adapter';
import {
  IDENTITY_LOOKUP_TIMEOUT_MS,
  PayerIdentityService,
} from './payer-identity.service';

// Jest cannot load the real adapter (see 02-ARCHITECTURE, Testing approach).
jest.mock('./concordium-client.adapter', () => ({
  ConcordiumClientAdapter: class ConcordiumClientAdapter {},
}));

function setup(ttlSeconds = 600) {
  const chain = {
    getAccountIdentityProviderId: jest.fn((): Promise<number | undefined> =>
      Promise.resolve(0),
    ),
    getIdentityProviderNames: jest.fn(() =>
      Promise.resolve(new Map([[0, 'Concordium testnet IP']])),
    ),
  };
  const service = new PayerIdentityService(
    { identityCacheTtlSeconds: ttlSeconds } as AppConfigService,
    chain as unknown as ConcordiumClientAdapter,
  );
  return { service, chain };
}

describe('PayerIdentityService', () => {
  afterEach(() => jest.useRealTimers());

  it('names the provider behind the account', async () => {
    const { service, chain } = setup();
    await expect(service.identityProviderOf('payer')).resolves.toBe(
      'Concordium testnet IP',
    );
    expect(chain.getAccountIdentityProviderId).toHaveBeenCalledWith('payer');
  });

  it('caches the answer and the provider list', async () => {
    const { service, chain } = setup();
    await service.identityProviderOf('one');
    await service.identityProviderOf('one');
    await service.identityProviderOf('two');
    expect(chain.getAccountIdentityProviderId).toHaveBeenCalledTimes(2);
    expect(chain.getIdentityProviderNames).toHaveBeenCalledTimes(1);
  });

  it('looks again once the cache has expired', async () => {
    jest.useFakeTimers();
    const { service, chain } = setup(60);
    await service.identityProviderOf('payer');
    jest.advanceTimersByTime(61_000);
    await service.identityProviderOf('payer');
    expect(chain.getAccountIdentityProviderId).toHaveBeenCalledTimes(2);
  });

  it('answers unknown within the timeout when the node hangs', async () => {
    jest.useFakeTimers();
    const { service, chain } = setup();
    chain.getAccountIdentityProviderId.mockReturnValue(
      new Promise(() => undefined),
    );
    const answer = service.identityProviderOf('payer');
    await jest.advanceTimersByTimeAsync(IDENTITY_LOOKUP_TIMEOUT_MS);
    await expect(answer).resolves.toBe('unknown');
  });

  it.each([
    [
      'the node fails',
      (c: ReturnType<typeof setup>['chain']) =>
        c.getAccountIdentityProviderId.mockRejectedValue(new Error('down')),
    ],
    [
      'the provider list fails',
      (c: ReturnType<typeof setup>['chain']) =>
        c.getIdentityProviderNames.mockRejectedValue(new Error('down')),
    ],
    [
      'the account names no provider',
      (c: ReturnType<typeof setup>['chain']) =>
        c.getAccountIdentityProviderId.mockResolvedValue(undefined),
    ],
    [
      'the provider is not listed',
      (c: ReturnType<typeof setup>['chain']) =>
        c.getAccountIdentityProviderId.mockResolvedValue(9),
    ],
  ])('answers unknown when %s, and does not cache it', async (_l, breakIt) => {
    const { service, chain } = setup();
    breakIt(chain);
    await expect(service.identityProviderOf('payer')).resolves.toBe('unknown');
    await service.identityProviderOf('payer');
    expect(chain.getAccountIdentityProviderId).toHaveBeenCalledTimes(2);
  });

  it('answers unknown without a payer, without asking', async () => {
    const { service, chain } = setup();
    await expect(service.identityProviderOf(undefined)).resolves.toBe(
      'unknown',
    );
    expect(chain.getAccountIdentityProviderId).not.toHaveBeenCalled();
  });
});
