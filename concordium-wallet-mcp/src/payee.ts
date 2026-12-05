import type { NetworkName } from './config.js';
import { unwrap, type RegistryCall } from './registry.js';

const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{50}$/;

export type AgentCheck = {
  agentId: string;
  owner: string;
  status: string;
  agentWallet: string | null;
  walletMatches: boolean;
  badgeValid: boolean;
  /** Each badge check the registry ran, by name. */
  checks: Record<string, boolean>;
  issues: string[];
};

export type PayeeReport = {
  address: string;
  network: NetworkName;
  /** True only for a registered, Active agent with a valid badge whose payment wallet is this address. */
  verified: boolean;
  /** `unknown` when the registry could not be asked: never treated as verified. */
  outcome:
    | 'verified'
    | 'not_verified'
    | 'not_registered'
    | 'unknown'
    | 'invalid_address';
  verdict: string;
  agents: AgentCheck[];
};

/** A string or number as text; anything else as empty. */
const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

const asObject = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};

function agentWalletOf(value: unknown): string | null {
  const result = unwrap(value);
  if (typeof result === 'string') return result;
  const wallet = asObject(result).agent_wallet ?? asObject(result).agentWallet;
  return typeof wallet === 'string' && wallet ? wallet : null;
}

/**
 * Asks the registry whether an address is a registered, Active agent with a
 * valid badge. `check_account_badges` lists the agents the address owns, with
 * each badge check; `get_agent_wallet` gives each agent's payment wallet, so
 * the address a payment goes to can be matched to the agent.
 * The registry can only be searched by owner: a payment wallet that is not
 * also the owner's account cannot be found this way, and is reported as not
 * registered.
 */
export async function checkPayee(
  address: string,
  network: NetworkName,
  call: RegistryCall,
): Promise<PayeeReport> {
  const base = { address, network, agents: [] as AgentCheck[] };
  if (!BASE58_ADDRESS.test(address)) {
    return {
      ...base,
      verified: false,
      outcome: 'invalid_address',
      verdict:
        'Not an address: a Concordium account address has 50 characters.',
    };
  }

  let agents: AgentCheck[];
  try {
    const listing = asObject(
      unwrap(await call('check_account_badges', { owner_account: address })),
    );
    const rows = Array.isArray(listing.agents) ? listing.agents : [];
    agents = await Promise.all(
      rows.map(async (row) => {
        const item = asObject(row);
        const onChain = asObject(item.on_chain);
        const tokenId = text(item.token_id);
        const wallet = tokenId
          ? agentWalletOf(await call('get_agent_wallet', { token_id: tokenId }))
          : null;
        const checks: Record<string, boolean> = {};
        for (const [name, value] of Object.entries(asObject(item.checks))) {
          if (typeof value === 'boolean') checks[name] = value;
        }
        return {
          agentId: tokenId,
          owner: text(onChain.owner_account),
          status: text(onChain.status),
          agentWallet: wallet,
          walletMatches: wallet === address,
          badgeValid: item.badge_valid === true,
          checks,
          issues: Array.isArray(item.issues) ? item.issues.map(String) : [],
        } satisfies AgentCheck;
      }),
    );
  } catch (error) {
    return {
      ...base,
      verified: false,
      outcome: 'unknown',
      verdict: `Could not check: the registry did not answer properly (${(error as Error).message}). This is treated as not verified.`,
    };
  }

  if (agents.length === 0) {
    return {
      ...base,
      verified: false,
      outcome: 'not_registered',
      verdict: `Not verified: no registered agent is owned by this address on ${network}. (The registry can only be searched by owner account.)`,
    };
  }

  const good = agents.find(
    (a) =>
      a.status.toLowerCase() === 'active' &&
      a.badgeValid &&
      a.walletMatches &&
      a.owner === address,
  );
  if (good) {
    return {
      ...base,
      agents,
      verified: true,
      outcome: 'verified',
      verdict: `Verified: this address owns agent #${good.agentId}, which is Active, has a valid badge, and uses this address as its payment wallet (${network}).`,
    };
  }

  const problems = agents.map((a) => {
    const why: string[] = [];
    if (a.status.toLowerCase() !== 'active')
      why.push(`status is ${a.status || 'unknown'}, not Active`);
    if (!a.badgeValid) why.push('the badge is not valid');
    if (!a.walletMatches) why.push('its payment wallet is a different address');
    if (a.owner !== address) why.push('its owner is a different address');
    return `agent #${a.agentId}: ${why.join(', ')}`;
  });
  return {
    ...base,
    agents,
    verified: false,
    outcome: 'not_verified',
    verdict: `Not verified: ${problems.join('; ')}.`,
  };
}

/** Remembers answers briefly so one payment does not ask the registry twice. */
export function cachedPayeeCheck(
  call: RegistryCall,
  network: NetworkName,
  ttlMs = 60_000,
  now: () => number = Date.now,
) {
  const cache = new Map<string, { at: number; report: PayeeReport }>();
  return async (address: string): Promise<PayeeReport> => {
    const hit = cache.get(address);
    if (hit && now() - hit.at < ttlMs) return hit.report;
    const report = await checkPayee(address, network, call);
    // An answer that is "unknown" is retried next time.
    if (report.outcome !== 'unknown') {
      cache.set(address, { at: now(), report });
    }
    return report;
  };
}
