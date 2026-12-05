import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createRemoteServer } from './remote.js';

const JOB = 'sl_aj_01ABC';

async function connect(fetcher: typeof fetch) {
  const server = createRemoteServer(fetcher);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

test('hosted verify_report takes a job id or a report, both optional in the schema', async () => {
  const client = await connect((() => json({})) as typeof fetch);
  const { tools } = await client.listTools();
  const tool = tools.find((t) => t.name === 'verify_report');
  const schema = tool?.inputSchema as {
    properties: Record<string, unknown>;
    required?: string[];
  };
  assert.deepEqual(Object.keys(schema.properties).sort(), [
    'analyzeJobId',
    'report',
  ]);
  assert.equal(schema.required?.length ?? 0, 0);
  await client.close();
});

test('hosted verify_report by job id calls the stored-report route', async () => {
  const paths: string[] = [];
  const client = await connect(((url: string) => {
    paths.push(new URL(url).pathname);
    return json({ status: 'valid', valid: true, reasons: [] });
  }) as unknown as typeof fetch);
  const result = await client.callTool({
    name: 'verify_report',
    arguments: { analyzeJobId: JOB },
  });
  assert.deepEqual(paths, [`/v1/proofs/${JOB}`]);
  assert.equal(result.isError ?? false, false);
  assert.equal(
    (result.structuredContent as { status: string }).status,
    'valid',
  );
  await client.close();
});

test('hosted verify_report refuses neither and both', async () => {
  const client = await connect((() => json({})) as typeof fetch);
  for (const args of [{}, { analyzeJobId: JOB, report: {} }]) {
    const result = await client.callTool({
      name: 'verify_report',
      arguments: args,
    });
    assert.equal(result.isError, true);
  }
  await client.close();
});

test('a hosted analysis call returns the job id from the API', async () => {
  const client = await connect((() =>
    json({ analyzeJobId: JOB, status: 'queued' })) as typeof fetch);
  const result = await client.callTool({
    name: 'analyze_technology',
    arguments: { url: 'https://example.com' },
  });
  assert.equal(
    (result.structuredContent as { analyzeJobId: string }).analyzeJobId,
    JOB,
  );
  await client.close();
});
