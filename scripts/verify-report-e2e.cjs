// End to end, on this machine, with the chain mocked: verify_report by job id through the
// MCP code path (the hosted server's tool, its wait-and-retry) against the real backend
// verification code (compiled output) behind real HTTP routes.
//
//   npm run build && node scripts/verify-report-e2e.cjs
//
// It starts no database, no Redis and makes no network call beyond localhost. The chain and
// the registry are in-memory fakes; the hashing, the verification and the routes are the real code.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
const dist = (p) => require(path.join(root, 'dist/src', p));

const { Test } = require('@nestjs/testing');
const { FastifyAdapter } = require('@nestjs/platform-fastify');
const { ProofsController } = dist('proofs/proofs.controller');
const { ProofVerificationService } = dist('proofs/proof-verification.service');
const { ReportHashService, anchorPayload } = dist('proofs/report-hash.service');
const { Canonicalizer } = dist('proofs/canonicalizer');
const { AgentStatusService } = dist('proofs/agent-status.service');
const { ReportsService } = dist('proofs/reports.service');
const { buildReport } = dist('analyze/report');

const A = '3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht';
const TX = 'b'.repeat(64);
const BLOCK = 'c'.repeat(64);
const PORT = 3055;

// ---- the world: jobs and a chain whose state the scenarios change ----
const hashes = new ReportHashService(new Canonicalizer());
const jobs = new Map();
let chainMode = 'final'; // final | committed | finalize-after | none
let finalizeAt = 0;

const result = { technologies: [{ name: 'Cloudflare' }], seo: null };
const newJob = async (id, overrides = {}) => {
  const base = { id, status: 'completed', result, paymentNetwork: null, payerIdentityProvider: null };
  const reportHash = await hashes.hash(buildReport(base));
  const job = { ...base, anchorStatus: 'anchored', reportHash, anchorTxHash: TX, anchoredAt: new Date('2026-12-05T12:00:00Z'), ...overrides };
  jobs.set(id, job);
  return job;
};

const prisma = {
  analyzeJob: {
    findUnique: async ({ where }) => jobs.get(where.id) ?? null,
    findFirst: async ({ where }) => {
      for (const j of jobs.values()) {
        if (where.anchorTxHash && typeof where.anchorTxHash === 'string' && j.anchorTxHash === where.anchorTxHash) return j;
        if (where.reportHash && j.reportHash === where.reportHash && j.anchorTxHash) return j;
      }
      return null;
    },
  },
};
const config = { concordium: { sitelenzAccount: A, agentTokenId: '1597', registryNetwork: 'testnet', explorerBase: 'https://explorer' } };
const chain = {
  getTransaction: async (hash) => {
    if (chainMode === 'none') return undefined;
    const job = [...jobs.values()].find((j) => j.anchorTxHash === hash);
    const base = { txHash: hash, sender: A, blockHash: BLOCK, transactionType: 'registerData', registeredDataHex: Buffer.from(anchorPayload(job?.reportHash ?? 'x')).toString('hex') };
    const finalNow = chainMode === 'final' || (chainMode === 'finalize-after' && Date.now() >= finalizeAt);
    return { ...base, status: finalNow ? 'finalized' : 'committed' };
  },
};
const registry = { agentOf: async () => ({ network: 'testnet', owner_account: A, status: 'Active' }) };
const verification = new ProofVerificationService(
  prisma, config, chain, hashes, new AgentStatusService(config, registry), new ReportsService(prisma, config, {}),
);

(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [ProofsController],
    providers: [{ provide: ProofVerificationService, useValue: verification }],
  }).compile();
  const app = moduleRef.createNestApplication(new FastifyAdapter());
  await app.listen(PORT, '127.0.0.1');

  const { createRemoteServer } = await import(pathToFileURL(path.join(root, 'mcp-server/dist/remote.js')).href);
  const sdk = (p) => import(pathToFileURL(path.join(root, 'mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm', p)).href);
  const { Client } = await sdk('client/index.js');
  const { InMemoryTransport } = await sdk('inMemory.js');

  const calls = [];
  const fetcher = (url, init) => {
    const local = String(url).replace('https://staging.sitelenz.online', `http://127.0.0.1:${PORT}`);
    calls.push(local.replace(`http://127.0.0.1:${PORT}`, ''));
    return fetch(local, init);
  };
  const server = createRemoteServer(fetcher);
  const [c, s] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'e2e', version: '1' });
  await Promise.all([server.connect(s), client.connect(c)]);

  const verify = async (args) => {
    calls.length = 0;
    const started = Date.now();
    const out = await client.callTool({ name: 'verify_report', arguments: args });
    const text = out.content?.[0]?.text ?? '';
    let parsed = out.structuredContent;
    if (!parsed) { try { parsed = JSON.parse(text); } catch { parsed = { message: text }; } }
    return { out: parsed, error: out.isError === true, seconds: (Date.now() - started) / 1000, calls: [...calls] };
  };
  const rows = [];
  const record = (name, r, expectation) => {
    rows.push(`${name.padEnd(62)} status=${String(r.out.status).padEnd(12)} valid=${String(r.out.valid).padEnd(5)} ${String(r.out.reasons ?? '')}  ${r.seconds.toFixed(1)}s  api calls=${r.calls.length}`);
    expectation(r);
  };

  // A. final anchor, by job id
  chainMode = 'final';
  await newJob('sl_aj_final');
  record('A. matching report, anchor final, by job id', await verify({ analyzeJobId: 'sl_aj_final' }), (r) => {
    assert.equal(r.out.status, 'valid'); assert.equal(r.out.valid, true); assert.equal(r.calls.length, 1); assert.ok(r.seconds < 5);
  });

  // B. final anchor, by the full report (as the result route returns it)
  const held = { ...buildReport(jobs.get('sl_aj_final')), proof: { anchorTxHash: TX } };
  record('B. matching full report, anchor final', await verify({ report: held }), (r) => {
    assert.equal(r.out.status, 'valid'); assert.equal(r.out.valid, true);
  });

  // C. anchor in a block but not final, and it stays that way: the tool waits ~20 s, then pending
  chainMode = 'committed';
  await newJob('sl_aj_pending', { anchorStatus: 'pending', anchoredAt: null });
  record('C. matching, anchor NOT final for the whole wait', await verify({ analyzeJobId: 'sl_aj_pending' }), (r) => {
    assert.equal(r.out.status, 'pending'); assert.equal(r.out.valid, null); assert.equal(r.out.anchorTxHash, TX);
    assert.ok(r.seconds >= 19.5 && r.seconds <= 26, `waited ${r.seconds}s`);
    assert.ok(r.calls.length >= 4, 'it asked again several times');
    assert.ok(r.out.valid !== false, 'never valid:false for a pending anchor');
  });

  // D. not final at first, final after 7 s: the tool retries and returns valid, before 20 s
  chainMode = 'finalize-after';
  finalizeAt = Date.now() + 7000;
  record('D. anchor becomes final 7 s into the wait', await verify({ analyzeJobId: 'sl_aj_pending' }), (r) => {
    assert.equal(r.out.status, 'valid'); assert.equal(r.out.valid, true);
    assert.ok(r.seconds >= 6 && r.seconds < 15, `returned after ${r.seconds}s`);
  });

  // E. tampered stored result: the content is compared first, so it is a mismatch at once
  chainMode = 'final';
  const tampered = await newJob('sl_aj_tampered');
  jobs.set('sl_aj_tampered', { ...tampered, result: { technologies: [{ name: 'Something else' }], seo: null } });
  record('E. stored result changed after it was anchored (final)', await verify({ analyzeJobId: 'sl_aj_tampered' }), (r) => {
    assert.equal(r.out.status, 'invalid'); assert.equal(r.out.valid, false); assert.deepEqual(r.out.reasons, ['report_hash_mismatch']); assert.ok(r.seconds < 5);
  });

  // F. tampered full report while the anchor is still pending: mismatch at once, no waiting
  chainMode = 'committed';
  const forged = { ...held, technologies: [{ name: 'Forged' }] };
  record('F. full report changed, anchor still pending', await verify({ report: forged }), (r) => {
    assert.equal(r.out.status, 'invalid'); assert.equal(r.out.valid, false); assert.deepEqual(r.out.reasons, ['report_hash_mismatch']); assert.ok(r.seconds < 5);
  });

  // G. never anchored
  await newJob('sl_aj_none', { anchorStatus: null, anchorTxHash: null, reportHash: null, anchoredAt: null });
  record('G. job that was never anchored', await verify({ analyzeJobId: 'sl_aj_none' }), (r) => {
    assert.equal(r.out.status, 'not_anchored'); assert.equal(r.out.valid, false); assert.ok(r.seconds < 5);
  });

  // H. anchor still queued (no transaction yet): pending, waits, never valid:false
  await newJob('sl_aj_queued', { anchorStatus: 'pending', anchorTxHash: null, reportHash: null, anchoredAt: null });
  record('H. anchor queued, no transaction yet (waits the full 20 s)', await verify({ analyzeJobId: 'sl_aj_queued' }), (r) => {
    assert.equal(r.out.status, 'pending'); assert.equal(r.out.valid, null); assert.ok(r.seconds >= 19.5 && r.seconds <= 26);
  });

  // I. the job id is checked before anything is sent
  const bad = await verify({ analyzeJobId: '../etc/passwd' });
  rows.push(`${'I. a job id that is not a job id'.padEnd(62)} refused before any request  api calls=${bad.calls.length}`);
  assert.equal(bad.error, true); assert.equal(bad.calls.length, 0);

  console.log(rows.join('\n'));
  console.log('\nAll scenarios passed.');
  await client.close();
  await app.close();
})().catch((error) => {
  console.error('FAILED:', error);
  process.exit(1);
});
