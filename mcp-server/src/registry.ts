export const TOKEN_ID = '1597';
export const BADGE_ADDRESS = 'JyP9V3C49yuXdooQF4fSA';

export type RegistryCall = (
  name: string,
  args: Record<string, unknown>,
) => Promise<unknown>;

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function unwrapRegistry(value: unknown): unknown {
  const response = object(value);
  if (response.isError) throw new Error('Registry MCP returned an error');
  if (Array.isArray(response.content)) {
    const text = response.content
      .map((item) => object(item).text)
      .find((item) => typeof item === 'string');
    if (typeof text === 'string') {
      try {
        return JSON.parse(text);
      } catch {
        throw new Error('Registry MCP returned an unreadable response');
      }
    }
  }
  return response.structuredContent ?? value;
}

export async function checkIdentity(
  registryCall: RegistryCall,
  payTo?: string,
) {
  const [agentRaw, badgeRaw, walletRaw] = await Promise.all([
    registryCall('agent_of', { token_id: TOKEN_ID, network: 'testnet' }),
    registryCall('check_badge', { id: BADGE_ADDRESS, network: 'testnet' }),
    registryCall('get_agent_wallet', {
      token_id: TOKEN_ID,
      network: 'testnet',
    }),
  ]);
  const agent = object(unwrapRegistry(agentRaw));
  const badge = object(unwrapRegistry(badgeRaw));
  const walletResult = unwrapRegistry(walletRaw);
  const walletObj = object(walletResult);
  const agentWallet = String(
    (typeof walletResult === 'string' ? walletResult : undefined) ??
      walletObj.agent_wallet ??
      walletObj.agentWallet ??
      walletObj.wallet ??
      agent.agent_wallet ??
      agent.agentWallet ??
      '',
  );
  const owner = String(agent.owner_account ?? agent.ownerAccount ?? '');
  const status = String(agent.status ?? '');
  const badgeValid =
    badge.badge_valid === true ||
    badge.badgeValid === true ||
    badge.valid === true;
  const reasons: string[] = [];
  if (!badgeValid) reasons.push('the token 1597 badge is not valid');
  if (status.toLowerCase() !== 'active')
    reasons.push('the registered agent is not Active');
  if (!owner || owner !== agentWallet)
    reasons.push('the agent owner and agent wallet do not match');
  if (payTo && agentWallet !== payTo)
    reasons.push('the 402 payTo does not match token 1597 agent wallet');
  if (reasons.length)
    throw new Error(`Trust check refused payment: ${reasons.join('; ')}`);
  return {
    tokenId: TOKEN_ID,
    network: 'testnet',
    registry: '<12802,0>',
    owner,
    agentWallet,
    badgeValid,
    status,
    badge,
  };
}

export async function registryMcpCall(
  config: { registryUrl: string },
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(config.registryUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: { ...args, network: 'testnet' },
      },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error(`Registry MCP request failed with HTTP ${response.status}`);
  const raw = await response.text();
  const json = raw.trimStart().startsWith('{')
    ? raw
    : raw
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5))
        .join('');
  const payload = object(JSON.parse(json));
  if (payload.error) throw new Error('Registry MCP call failed');
  return payload.result;
}
