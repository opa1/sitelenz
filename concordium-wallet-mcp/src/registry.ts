import type { NetworkName } from './config.js';

/** One call to a tool of the hosted Concordium Agent Registry MCP server. */
export type RegistryCall = (
  tool: string,
  args: Record<string, unknown>,
) => Promise<unknown>;

const asObject = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};

/** The registry wraps its answer in MCP content; this returns the JSON inside. */
export function unwrap(result: unknown): unknown {
  const response = asObject(result);
  if (response.isError) throw new Error('The registry returned an error');
  if (Array.isArray(response.content)) {
    const text = response.content
      .map((item) => asObject(item).text)
      .find((item) => typeof item === 'string');
    if (typeof text === 'string') {
      try {
        return JSON.parse(text);
      } catch {
        throw new Error('The registry returned an unreadable answer');
      }
    }
  }
  return response.structuredContent ?? result;
}

/**
 * A registry caller for one network. The hosted server takes the network as
 * an argument of every tool; this adds it, so the setting decides it.
 * (Approach copied from the SiteLenz MCP server, adapted: JSON-RPC over
 * HTTP, answer as JSON or as one server-sent event.)
 */
export function createRegistryCall(
  url: string,
  network: NetworkName,
  fetcher: typeof fetch = fetch,
): RegistryCall {
  return async (tool, args) => {
    const response = await fetcher(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: tool, arguments: { ...args, network } },
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`The registry answered HTTP ${response.status}`);
    }
    const raw = await response.text();
    const json = raw.trimStart().startsWith('{')
      ? raw
      : raw
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5))
          .join('');
    let payload: Record<string, unknown>;
    try {
      payload = asObject(JSON.parse(json));
    } catch {
      throw new Error('The registry returned an unreadable answer');
    }
    if (payload.error) throw new Error('The registry call failed');
    return payload.result;
  };
}
