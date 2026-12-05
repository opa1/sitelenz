import { createHash } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import type { AnalyzeJob } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { ConcordiumClientAdapter } from '../concordium/concordium-client.adapter';
import type { ChainTransaction } from '../concordium/concordium.types';
import type { RegistryService } from '../concordium/registry.service';
import type { AppConfigService } from '../config';
import { AgentStatusService } from './agent-status.service';
import type { Canonicalizer } from './canonicalizer';
import {
  ProofVerificationService,
  RETRY_AFTER_SECONDS,
} from './proof-verification.service';
import { ReportHashService } from './report-hash.service';
import { ReportsService, type AnchorJobData } from './reports.service';

// Jest cannot load the real adapter (see 02-ARCHITECTURE, Testing approach).
jest.mock('../concordium/concordium-client.adapter', () => ({
  ConcordiumClientAdapter: class ConcordiumClientAdapter {},
}));

const A = 'account-a';
const TX = 'b'.repeat(64);
const BLOCK = 'c'.repeat(64);

/** A stand-in for RFC 8785: JSON with sorted keys. */
const sorted = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );
const canonicalizer: Canonicalizer = {
  canonicalize: (value: unknown) => Promise.resolve(sorted(value)),
};
const sha = (value: unknown) =>
  createHash('sha256').update(sorted(value)).digest('hex');

const RESULT = { technologies: [{ name: 'Cloudflare' }], seo: null };
const TAMPERED = { technologies: [{ name: 'Other' }], seo: null };
const HASH = sha(RESULT);

/** What the node says about the anchor, by stage. */
const payload = (hash = HASH) =>
  Buffer.from(`sitelenz:v1:${hash}`).toString('hex');
const received: ChainTransaction = { txHash: TX, status: 'received' };
const committed = (overrides: Partial<ChainTransaction> = {}) =>
  ({
    txHash: TX,
    status: 'committed',
    sender: A,
    blockHash: BLOCK,
    transactionType: 'registerData',
    registeredDataHex: payload(),
    ...overrides,
  }) as ChainTransaction;
const final = (overrides: Partial<ChainTransaction> = {}) =>
  committed({ status: 'finalized', ...overrides });

const storedJob = (overrides: Partial<AnalyzeJob> = {}) =>
  ({
    id: 'job1',
    result: RESULT,
    paymentNetwork: null,
    payerIdentityProvider: null,
    anchorStatus: 'anchored',
    reportHash: HASH,
    anchorTxHash: TX,
    anchoredAt: new Date(0),
    ...overrides,
  }) as unknown as AnalyzeJob;

interface Given {
  /** The job the stored route reads. */
  job?: AnalyzeJob | null;
  /** What the node answers; undefined means it does not know the hash. */
  tx?: ChainTransaction;
  nodeDown?: boolean;
  agent?: Record<string, unknown>;
  /** Jobs SiteLenz has anchored, for lookups by content and by transaction. */
  recorded?: Partial<AnalyzeJob>[];
}

function setup(given: Given = {}) {
  const job = 'job' in given ? given.job : storedJob();
  const tx = 'tx' in given ? given.tx : final();
  const recorded = given.recorded ?? [
    { reportHash: HASH, anchorTxHash: TX, anchorStatus: 'anchored' },
  ];
  const config = {
    concordium: {
      sitelenzAccount: A,
      agentTokenId: '1597',
      registryNetwork: 'testnet',
      explorerBase: 'https://explorer',
    },
  } as unknown as AppConfigService;
  const prisma = {
    analyzeJob: {
      findUnique: () => Promise.resolve(job),
      findFirst: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          recorded.find((row) =>
            typeof where.anchorTxHash === 'string'
              ? row.anchorTxHash === where.anchorTxHash
              : row.reportHash === where.reportHash,
          ) ?? null,
        ),
    },
  } as unknown as PrismaService;
  const chain = {
    getTransaction: jest.fn(() =>
      given.nodeDown ? Promise.reject(new Error('down')) : Promise.resolve(tx),
    ),
  };
  const registry = {
    agentOf: jest.fn(() =>
      Promise.resolve({
        network: 'testnet',
        owner_account: A,
        status: 'Active',
        ...given.agent,
      }),
    ),
  };
  const service = new ProofVerificationService(
    prisma,
    config,
    chain as unknown as ConcordiumClientAdapter,
    new ReportHashService(canonicalizer),
    new AgentStatusService(config, registry as unknown as RegistryService),
    new ReportsService(prisma, config, {} as Queue<AnchorJobData>),
  );
  return { service, chain, registry };
}

/** A report as a caller holds it: the result route's answer. */
const held = (
  content: object = RESULT,
  proof: object = { anchorTxHash: TX },
) => ({ ...content, proof });

describe('ProofVerificationService: final anchors', () => {
  it('stored report: valid, with the transaction and block', async () => {
    const { service } = setup();
    await expect(service.verifyStored('job1')).resolves.toEqual({
      status: 'valid',
      valid: true,
      reasons: [],
      reportHash: HASH,
      anchorTxHash: TX,
      blockHash: BLOCK,
      explorerUrl: `https://explorer/transaction/${TX}`,
      agent: { tokenId: '1597', registry: '<12802,0>', network: 'testnet' },
    });
  });

  it('submitted report: valid, whatever the order of its keys', async () => {
    const { service } = setup({ job: null });
    const { proof, seo, technologies } = held() as ReturnType<typeof held> &
      typeof RESULT;
    await expect(
      service.verifySubmitted({ proof, seo, technologies }),
    ).resolves.toMatchObject({ status: 'valid', valid: true });
  });

  it('submitted report without a proof block: found by its content', async () => {
    const { service } = setup({ job: null });
    await expect(service.verifySubmitted(RESULT)).resolves.toMatchObject({
      status: 'valid',
      anchorTxHash: TX,
    });
  });

  it.each([
    ['a changed value', TAMPERED],
    ['an added field', { ...RESULT, extra: 1 }],
    ['a removed field', { technologies: RESULT.technologies }],
  ])('tampered while final (%s): report_hash_mismatch', async (_l, content) => {
    const { service } = setup();
    await expect(service.verifySubmitted(held(content))).resolves.toMatchObject(
      {
        status: 'invalid',
        valid: false,
        reasons: ['report_hash_mismatch'],
      },
    );
  });

  it('a stored result changed after it was anchored: report_hash_mismatch', async () => {
    const { service } = setup({ job: storedJob({ result: TAMPERED }) });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'invalid',
      reasons: ['report_hash_mismatch'],
    });
  });

  it.each([
    ['another sender', final({ sender: 'someone' }), 'wrong_sender'],
    [
      'other data',
      final({ registeredDataHex: Buffer.from('hi').toString('hex') }),
      'not_a_sitelenz_anchor',
    ],
    [
      'a transfer',
      final({ transactionType: 'transfer', registeredDataHex: undefined }),
      'not_a_data_registration',
    ],
  ])('%s: invalid', async (_label, tx, reason) => {
    const { service } = setup({ tx });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'invalid',
      valid: false,
      reasons: [reason],
    });
  });

  it.each([
    ['an inactive agent', { status: 'Revoked' }, 'agent_not_active'],
    [
      'an agent owned by someone else',
      { owner_account: 'x' },
      'agent_not_owned_by_sender',
    ],
    [
      'a registry answer for another network',
      { network: 'mainnet' },
      'agent_check_unavailable',
    ],
  ])('%s: invalid', async (_label, agent, reason) => {
    const { service } = setup({ agent });
    const verdict = await service.verifyStored('job1');
    expect(verdict).toMatchObject({ status: 'invalid', valid: false });
    expect(verdict.reasons).toContain(reason);
  });
});

describe('ProofVerificationService: anchors not final yet', () => {
  it.each([
    ['in a block', committed()],
    ['not in a block yet', received],
  ])('matching and %s: pending, not invalid', async (_label, tx) => {
    const { service, registry } = setup({ tx });
    const verdict = await service.verifyStored('job1');
    expect(verdict).toMatchObject({
      status: 'pending',
      valid: null,
      anchorTxHash: TX,
      retryAfterSeconds: RETRY_AFTER_SECONDS,
    });
    expect(verdict.reasons).toEqual(['anchor_not_final']);
    // Nothing else is asked before there is something to decide.
    expect(registry.agentOf).not.toHaveBeenCalled();
  });

  it.each([
    ['in a block', committed()],
    ['not in a block yet', received],
  ])('tampered while pending (%s): report_hash_mismatch', async (_l, tx) => {
    const { service } = setup({ tx });
    await expect(
      service.verifySubmitted(held(TAMPERED)),
    ).resolves.toMatchObject({
      status: 'invalid',
      valid: false,
      reasons: ['report_hash_mismatch'],
    });
  });

  it('a stored result changed while its anchor is pending: report_hash_mismatch', async () => {
    const { service } = setup({
      tx: received,
      job: storedJob({ result: TAMPERED, anchorStatus: 'pending' }),
    });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'invalid',
      reasons: ['report_hash_mismatch'],
    });
  });

  it('matching, from a wrong sender, is invalid even before it is final', async () => {
    const { service } = setup({ tx: committed({ sender: 'someone' }) });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'invalid',
      reasons: ['wrong_sender'],
    });
  });

  it('a transaction the node does not know yet but SiteLenz sent: pending', async () => {
    const { service } = setup({ tx: undefined });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'pending',
      valid: null,
      reasons: ['anchor_not_visible_yet'],
    });
  });

  it('a transaction nobody sent: invalid, not pending', async () => {
    const { service } = setup({ tx: undefined, recorded: [] });
    await expect(
      service.verifySubmitted(held(RESULT, { anchorTxHash: 'd'.repeat(64) })),
    ).resolves.toMatchObject({
      status: 'invalid',
      reasons: ['anchor_transaction_not_found'],
    });
  });

  it('an anchor still queued (no transaction yet): pending with no hash', async () => {
    const { service, chain } = setup({
      job: storedJob({
        anchorStatus: 'pending',
        anchorTxHash: null,
        reportHash: null,
      }),
    });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'pending',
      valid: null,
      anchorTxHash: null,
      reasons: ['anchor_queued'],
      retryAfterSeconds: RETRY_AFTER_SECONDS,
    });
    expect(chain.getTransaction).not.toHaveBeenCalled();
  });
});

describe('ProofVerificationService: no anchor', () => {
  it('a job never queued for anchoring: not_anchored', async () => {
    const { service } = setup({
      job: storedJob({
        anchorStatus: null,
        anchorTxHash: null,
        reportHash: null,
      }),
    });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'not_anchored',
      valid: false,
      reasons: ['not_anchored'],
    });
  });

  it('a failed anchor whose content is anchored by another job: that anchor proves it', async () => {
    const { service } = setup({
      job: storedJob({
        anchorStatus: 'failed',
        anchorTxHash: null,
        reportHash: null,
      }),
    });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'valid',
      anchorTxHash: TX,
    });
  });

  it('a failed anchor: not_anchored, naming the failure', async () => {
    const { service, chain } = setup({
      recorded: [],
      job: storedJob({
        anchorStatus: 'failed',
        anchorTxHash: null,
        reportHash: null,
      }),
    });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'not_anchored',
      reasons: ['anchor_failed'],
    });
    expect(chain.getTransaction).not.toHaveBeenCalled();
  });

  it('content SiteLenz never anchored, with no proof block: not_anchored', async () => {
    const { service } = setup({ recorded: [] });
    await expect(service.verifySubmitted(RESULT)).resolves.toMatchObject({
      status: 'not_anchored',
      valid: false,
      reasons: ['not_anchored'],
    });
  });

  it('a job that has not completed: not_anchored', async () => {
    const { service } = setup({ job: storedJob({ result: null }) });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'not_anchored',
      reasons: ['job_not_completed'],
    });
  });

  it('an unknown job: 404', async () => {
    const { service } = setup({ job: null });
    await expect(service.verifyStored('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('ProofVerificationService: the node', () => {
  it('a node that cannot be reached is undecided, never a pass', async () => {
    const { service } = setup({ nodeDown: true });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      status: 'unavailable',
      valid: null,
      reasons: ['node_unavailable'],
      retryAfterSeconds: RETRY_AFTER_SECONDS,
    });
  });

  it('a tampered report is still caught while the node is down', async () => {
    const { service } = setup({ nodeDown: true });
    await expect(
      service.verifySubmitted(held(TAMPERED)),
    ).resolves.toMatchObject({
      status: 'invalid',
      reasons: ['report_hash_mismatch'],
    });
  });
});

describe('ProofVerificationService: bad input', () => {
  it.each([
    ['nothing', undefined, 'not_a_report'],
    ['a list', [], 'not_a_report'],
    [
      'a malformed hash',
      { proof: { anchorTxHash: 'abc' } },
      'no_anchor_transaction_in_proof',
    ],
    [
      'a hash that is not text',
      { proof: { anchorTxHash: 5 } },
      'no_anchor_transaction_in_proof',
    ],
  ])('submitting %s: invalid', async (_label, body, reason) => {
    const { service, chain } = setup();
    await expect(service.verifySubmitted(body)).resolves.toMatchObject({
      status: 'invalid',
      valid: false,
      reasons: [reason],
    });
    expect(chain.getTransaction).not.toHaveBeenCalled();
  });
});
