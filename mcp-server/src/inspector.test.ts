import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const expected = [
  'list_endpoints',
  'get_job',
  'get_result',
  'verify_report',
  'sitelenz_identity',
  'analyze_technology',
  'analyze_seo',
  'analyze_security',
  'analyze_business',
  'analyze_performance',
  'analyze_ux_accessibility',
  'analyze_screenshots',
  'analyze_ai_summary',
  'analyze_standard',
  'analyze_full',
];

test('MCP tools/list exposes every tool with an input schema', async () => {
  const key = 'c'.repeat(64);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./index.js', import.meta.url))],
    env: {
      ...process.env,
      SITELENZ_API_URL: 'http://localhost:1',
      CONCORDIUM_ACCOUNT: '3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht',
      CONCORDIUM_KEY: key,
    },
  });
  const client = new Client({ name: 'test-inspector', version: '1.0.0' });
  try {
    await client.connect(transport);
    const listing = await client.listTools();
    assert.deepEqual(
      listing.tools.map((tool: { name: string }) => tool.name).sort(),
      [...expected].sort(),
    );
    assert.ok(
      listing.tools.every(
        (tool: { inputSchema: { type?: string } }) =>
          tool.inputSchema.type === 'object',
      ),
    );
    const result = await client.callTool({
      name: 'get_job',
      arguments: { endpoint: 'technology', analyzeJobId: 'x' },
    });
    assert.equal(result.isError, true);
    assert.equal(JSON.stringify(result).includes(key), false);
  } finally {
    await client.close();
  }
});
