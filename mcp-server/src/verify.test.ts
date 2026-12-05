import assert from 'node:assert/strict';
import test from 'node:test';
import { enrichResult } from './report.js';
import { verifyReport, type Send } from './verify.js';

const TX = 'a'.repeat(64);
const JOB = 'sl_aj_01ABC';
const pending = {
  status: 'pending',
  valid: null,
  reasons: ['anchor_not_final'],
  anchorTxHash: TX,
  retryAfterSeconds: 5,
};
const valid = { status: 'valid', valid: true, reasons: [], anchorTxHash: TX };

/** A fake API that answers from a list, and a clock that only sleeping moves. */
function harness(answers: Array<Record<string, unknown>>) {
  const calls: Array<{ path: string; method: string; body?: string }> = [];
  let clock = 0;
  const slept: number[] = [];
  const send: Send = async (path, init) => {
    calls.push({
      path,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    const body = answers[Math.min(calls.length - 1, answers.length - 1)];
    return { status: 200, body };
  };
  const options = {
    now: () => clock,
    sleep: async (ms: number) => {
      slept.push(ms);
      clock += ms;
    },
  };
  return { send, options, calls, slept };
}

test('a job id is verified through the stored-report route', async () => {
  const { send, calls } = harness([valid]);
  const verdict = await verifyReport({ analyzeJobId: JOB }, send);
  assert.equal(verdict.status, 'valid');
  assert.deepEqual(calls, [
    { path: `/v1/proofs/${JOB}`, method: 'GET', body: undefined },
  ]);
});

test('a full report is posted unchanged', async () => {
  const report = { technologies: [], proof: { anchorTxHash: TX } };
  const { send, calls } = harness([valid]);
  await verifyReport({ report }, send);
  assert.equal(calls[0]?.method, 'POST');
  assert.equal(calls[0]?.path, '/v1/proofs/verify');
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), report);
});

test('it needs exactly one of a job id and a report', async () => {
  const { send, calls } = harness([valid]);
  await assert.rejects(verifyReport({}, send), /either analyzeJobId or report/);
  await assert.rejects(
    verifyReport({ analyzeJobId: JOB, report: {} }, send),
    /either analyzeJobId or report/,
  );
  await assert.rejects(verifyReport({ analyzeJobId: '../x' }, send), /sl_aj_/);
  assert.equal(calls.length, 0);
});

test('a pending anchor is retried until it is final', async () => {
  const { send, options, calls, slept } = harness([pending, pending, valid]);
  const verdict = await verifyReport({ analyzeJobId: JOB }, send, options);
  assert.equal(verdict.status, 'valid');
  assert.equal(calls.length, 3);
  assert.deepEqual(slept, [5000, 5000]);
});

test('a pending anchor that stays pending is returned as pending after 20 s, never as invalid', async () => {
  const { send, options, calls, slept } = harness([pending]);
  const verdict = await verifyReport({ analyzeJobId: JOB }, send, options);
  assert.equal(verdict.status, 'pending');
  assert.equal(verdict.valid, null);
  assert.equal(verdict.anchorTxHash, TX);
  assert.equal(
    slept.reduce((a, b) => a + b, 0),
    20_000,
  );
  assert.ok(calls.length >= 4 && calls.length <= 6);
});

test('an API that still answers valid:false anchor_not_final is treated as pending', async () => {
  const old = {
    valid: false,
    reasons: ['anchor_not_final'],
    anchorTxHash: TX,
  };
  const { send, options } = harness([old, old]);
  const verdict = await verifyReport({ analyzeJobId: JOB }, send, {
    ...options,
    waitMs: 6000,
  });
  assert.equal(verdict.status, 'pending');
  assert.equal(verdict.valid, null);
  assert.equal(verdict.anchorTxHash, TX);
});

test('answers that are decided are returned at once, without waiting', async () => {
  for (const decided of [
    { status: 'invalid', valid: false, reasons: ['report_hash_mismatch'] },
    { status: 'not_anchored', valid: false, reasons: ['not_anchored'] },
    valid,
  ]) {
    const { send, options, slept } = harness([decided]);
    const verdict = await verifyReport({ analyzeJobId: JOB }, send, options);
    assert.equal(verdict.status, decided.status);
    assert.deepEqual(slept, []);
  }
});

test('an API error is an error, not a verdict', async () => {
  const send: Send = async () => ({
    status: 404,
    body: { error: { message: 'Analyze job "x" not found' } },
  });
  await assert.rejects(verifyReport({ analyzeJobId: JOB }, send), /not found/);
});

test('paid tools return the job id with the report', () => {
  const result = enrichResult(
    {
      technologies: [],
      proof: { anchorTxHash: TX },
      payerIdentity: { statement: 'paid by an identity-backed account' },
    },
    { tokenId: '1597', badgeValid: true, agentWallet: 'wallet' },
    JOB,
  );
  assert.equal(result.analyzeJobId, JOB);
  assert.deepEqual(result.proof, { anchorTxHash: TX });
  assert.equal(
    result.payerIdentityProviderLine,
    'paid by an identity-backed account',
  );
});
