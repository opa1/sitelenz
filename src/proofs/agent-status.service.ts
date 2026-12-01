import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config';
import {
  RegistryRateLimitedError,
  RegistryService,
} from '../concordium/registry.service';

export const AGENT_LOOKUP_TIMEOUT_MS = 5_000;
/** How long an answer is reused: short, so a revocation shows soon. */
export const AGENT_CACHE_MS = 60_000;
const DEFAULT_BACKOFF_SECONDS = 30;

export type AgentProblem =
  | 'agent_not_configured'
  | 'agent_check_unavailable'
  | 'agent_not_owned_by_sender'
  | 'agent_not_active';

/**
 * Is the SiteLenz agent registered to Account A and Active? Asked of the Agent
 * Registry and cached. An answer that cannot be had is a problem, never a pass.
 */
@Injectable()
export class AgentStatusService {
  private readonly logger = new Logger(AgentStatusService.name);
  private cached?: { until: number; problems: Promise<AgentProblem[]> };

  constructor(
    private readonly appConfig: AppConfigService,
    private readonly registry: RegistryService,
  ) {}

  /** Empty when the agent is fine. */
  problems(): Promise<AgentProblem[]> {
    const { agentTokenId } = this.appConfig.concordium;
    if (!agentTokenId) return Promise.resolve(['agent_not_configured']);
    if (!this.cached || Date.now() >= this.cached.until) {
      const entry = {
        until: Date.now() + AGENT_CACHE_MS,
        problems: Promise.resolve<AgentProblem[]>([]),
      };
      entry.problems = this.look(agentTokenId).catch((err: unknown) => {
        // Ask again at once next time, unless the registry says to wait.
        entry.until =
          err instanceof RegistryRateLimitedError
            ? Date.now() +
              (err.retryAfterSeconds ?? DEFAULT_BACKOFF_SECONDS) * 1000
            : 0;
        this.logger.warn(
          `Agent check unavailable: ${err instanceof Error ? err.message : 'unknown error'}`,
        );
        return ['agent_check_unavailable'];
      });
      this.cached = entry;
    }
    return this.cached.problems;
  }

  private async look(tokenId: string): Promise<AgentProblem[]> {
    const agent = await this.registry.agentOf(tokenId, AGENT_LOOKUP_TIMEOUT_MS);
    const { sitelenzAccount, registryNetwork } = this.appConfig.concordium;
    if (
      agent.network !== registryNetwork ||
      typeof agent.owner_account !== 'string' ||
      typeof agent.status !== 'string'
    ) {
      throw new Error('the registry answer has an unexpected shape');
    }
    const problems: AgentProblem[] = [];
    if (agent.owner_account !== sitelenzAccount) {
      problems.push('agent_not_owned_by_sender');
    }
    if (agent.status !== 'Active') problems.push('agent_not_active');
    return problems;
  }
}
