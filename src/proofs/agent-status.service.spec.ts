import {
  RegistryRateLimitedError,
  type RegistryService,
} from '../concordium/registry.service';
import type { AppConfigService } from '../config';
import { AGENT_CACHE_MS, AgentStatusService } from './agent-status.service';

const ok = { network: 'testnet', owner_account: 'a', status: 'Active' };

function setup(agentTokenId = '1597') {
  const registry = { agentOf: jest.fn(() => Promise.resolve(ok)) };
  const service = new AgentStatusService(
    {
      concordium: {
        agentTokenId,
        sitelenzAccount: 'a',
        registryNetwork: 'testnet',
      },
    } as unknown as AppConfigService,
    registry as unknown as RegistryService,
  );
  return { service, registry };
}

describe('AgentStatusService', () => {
  afterEach(() => jest.useRealTimers());

  it('asks agent_of for the configured token and caches the answer', async () => {
    jest.useFakeTimers();
    const { service, registry } = setup();
    await expect(service.problems()).resolves.toEqual([]);
    await service.problems();
    expect(registry.agentOf).toHaveBeenCalledTimes(1);
    expect(registry.agentOf).toHaveBeenCalledWith('1597', 5_000);

    jest.advanceTimersByTime(AGENT_CACHE_MS);
    await service.problems();
    expect(registry.agentOf).toHaveBeenCalledTimes(2);
  });

  it('asks once for concurrent callers', async () => {
    const { service, registry } = setup();
    await Promise.all([service.problems(), service.problems()]);
    expect(registry.agentOf).toHaveBeenCalledTimes(1);
  });

  it('asks again at once after a failure', async () => {
    const { service, registry } = setup();
    registry.agentOf.mockRejectedValueOnce(new Error('timeout'));
    await expect(service.problems()).resolves.toEqual([
      'agent_check_unavailable',
    ]);
    await expect(service.problems()).resolves.toEqual([]);
  });

  it('waits as long as a rate limit asks', async () => {
    jest.useFakeTimers();
    const { service, registry } = setup();
    registry.agentOf.mockRejectedValueOnce(new RegistryRateLimitedError(20));
    await service.problems();
    await service.problems();
    expect(registry.agentOf).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(20_000);
    await service.problems();
    expect(registry.agentOf).toHaveBeenCalledTimes(2);
  });

  it('without a token id, says so and asks nothing', async () => {
    const { service, registry } = setup('');
    await expect(service.problems()).resolves.toEqual(['agent_not_configured']);
    expect(registry.agentOf).not.toHaveBeenCalled();
  });
});
