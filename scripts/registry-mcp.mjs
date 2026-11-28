#!/usr/bin/env node
/**
 * Calls the hosted Agent Registry MCP, testnet only. It signs and submits
 * nothing: only the read-only and "build" tools below can be called, and no key
 * is read.
 *
 *   node scripts/registry-mcp.mjs tools            # save the tool input schemas
 *   node scripts/registry-mcp.mjs call <tool> [args.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';

const URL_ =
  process.env.CONCORDIUM_REGISTRY_MCP_URL ||
  'https://agent-registry-mcp.concordium.com/mcp';
/** The server defaults to mainnet, so every call says testnet. */
const NETWORK = 'testnet';

/** Tools whose schemas are saved (P3 step 2). */
const SAVED_TOOLS = [
  'build_agent_card',
  'build_register',
  'build_set_agent_uri',
  'build_set_agent_wallet',
  'set_agent_wallet_canonical_bytes',
  'verify_agent_card',
  'check_badge',
  'check_account_badges',
  'agent_of',
  'is_active',
  'get_agent_wallet',
  'contract_info',
];
const CALLABLE = new Set([
  'contract_info',
  'build_agent_card',
  'verify_agent_card',
  'check_badge',
  'check_account_badges',
  'agent_of',
  'is_active',
  'get_agent_wallet',
]);

async function rpc(method, params, attempt = 1) {
  const response = await fetch(URL_, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'user-agent': 'registry-client',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 429 && attempt < 5) {
    const wait = Number(response.headers.get('retry-after')) || 10;
    console.error(`rate limited; waiting ${wait} s`);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    return rpc(method, params, attempt + 1);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
  // Plain JSON, or one JSON message in a server-sent event.
  const json = text.trimStart().startsWith('{')
    ? text
    : text
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5))
        .join('');
  const body = JSON.parse(json);
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

async function main() {
  const [command, tool, argsFile] = process.argv.slice(2);
  if (command === 'tools') {
    const { tools } = await rpc('tools/list', {});
    const saved = SAVED_TOOLS.map((name) => {
      const found = tools.find((t) => t.name === name);
      if (!found) throw new Error(`the server has no tool named ${name}`);
      return {
        name,
        description: found.description,
        inputSchema: found.inputSchema,
      };
    });
    writeFileSync(
      'agent-card/registry-tools.json',
      JSON.stringify(
        {
          source: URL_,
          method: 'tools/list',
          retrievedAt: new Date().toISOString(),
          tools: saved,
        },
        null,
        2,
      ) + '\n',
    );
    console.log(`saved ${saved.length} of ${tools.length} tool schemas`);
    console.log(`all tools: ${tools.map((t) => t.name).join(', ')}`);
    return;
  }
  if (command === 'call' && CALLABLE.has(tool)) {
    const args = argsFile ? JSON.parse(readFileSync(argsFile, 'utf8')) : {};
    const result = await rpc('tools/call', {
      name: tool,
      arguments: { ...args, network: NETWORK },
    });
    // The whole result, so nothing the tool returned is lost.
    process.stdout.write(JSON.stringify(result) + '\n');
    if (result.isError) process.exitCode = 1;
    return;
  }
  throw new Error(`usage: tools | call <${[...CALLABLE].join('|')}> [args.json]`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
