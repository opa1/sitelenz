import type { AppConfigService } from '../config';
import { HealthController } from '../health/health.controller';
import { ConcordiumHealthService } from './concordium-health.service';
import type { ConcordiumClientAdapter } from './concordium-client.adapter';

// Jest cannot load the real adapter (see 02-ARCHITECTURE, Testing approach).
jest.mock('./concordium-client.adapter', () => ({
  ConcordiumClientAdapter: class ConcordiumClientAdapter {},
}));

const config = {
  network: 'testnet',
  version: '1.0.0',
  concordium: {
    network: 'ccd:test',
    sitelenzAccount: 'account-a',
    sponsorAccount: 'account-b',
    sponsorMinBalanceCcd: 100,
  },
} as unknown as AppConfigService;

function setup() {
  const getBalanceMicroCcd = jest.fn<Promise<bigint>, [string]>();
  const service = new ConcordiumHealthService(config, {
    getBalanceMicroCcd,
  } as unknown as ConcordiumClientAdapter);
  return { service, getBalanceMicroCcd };
}

describe('ConcordiumHealthService', () => {
  afterEach(() => jest.useRealTimers());

  it('reports the accounts and the sponsor balance', async () => {
    const { service, getBalanceMicroCcd } = setup();
    getBalanceMicroCcd.mockResolvedValue(19_995_945_513n);

    await expect(service.status()).resolves.toEqual({
      network: 'ccd:test',
      payTo: 'account-a',
      sponsor: 'account-b',
      sponsorBalanceCcd: '19995.945513',
      sponsorLow: false,
    });
    expect(getBalanceMicroCcd).toHaveBeenCalledWith('account-b');
  });

  it('flags a balance below the threshold', async () => {
    const { service, getBalanceMicroCcd } = setup();
    getBalanceMicroCcd.mockResolvedValue(99_999_999n);
    await expect(service.status()).resolves.toMatchObject({
      sponsorBalanceCcd: '99.999999',
      sponsorLow: true,
    });
  });

  it('returns nulls instead of failing when the node errors', async () => {
    const { service, getBalanceMicroCcd } = setup();
    getBalanceMicroCcd.mockRejectedValue(new Error('unavailable'));
    await expect(service.status()).resolves.toMatchObject({
      sponsorBalanceCcd: null,
      sponsorLow: null,
    });
  });

  it('gives up on a slow node after 2 seconds', async () => {
    jest.useFakeTimers();
    const { service, getBalanceMicroCcd } = setup();
    getBalanceMicroCcd.mockReturnValue(new Promise<bigint>(() => {}));
    const status = service.status();
    await jest.advanceTimersByTimeAsync(2_000);
    await expect(status).resolves.toMatchObject({ sponsorBalanceCcd: null });
  });

  it('reuses a lookup for 30 seconds', async () => {
    jest.useFakeTimers();
    const { service, getBalanceMicroCcd } = setup();
    getBalanceMicroCcd.mockResolvedValue(1_000_000_000n);

    await Promise.all([service.status(), service.status()]);
    jest.advanceTimersByTime(29_999);
    await service.status();
    expect(getBalanceMicroCcd).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    await service.status();
    expect(getBalanceMicroCcd).toHaveBeenCalledTimes(2);
  });

  it('adds a concordium block to /health only when the service exists', async () => {
    const off = await new HealthController(config).check();
    expect(Object.keys(off)).toEqual([
      'status',
      'network',
      'version',
      'timestamp',
      'architecture',
      'endpoints',
    ]);

    const { service, getBalanceMicroCcd } = setup();
    getBalanceMicroCcd.mockResolvedValue(1_000_000_000n);
    const on = await new HealthController(config, service).check();
    expect(on).toMatchObject({ concordium: { sponsor: 'account-b' } });
  });
});
