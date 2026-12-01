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
import { ProofVerificationService } from './proof-verification.service';
import { ReportHashService } from './report-hash.service';
import { ReportsService, type AnchorJobData } from './reports.service';

// Jest cannot load the real adapter (see 02-ARCHITECTURE, Testing approach).
jest.mock('../concordium/concordium-client.adapter', () => ({
  ConcordiumClientAdapter: class ConcordiumClientAdapter {},
}));

const A = 'account-a';
const TX = 'b'.repeat(64);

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

const RESULT = { technologies: [{ name: 'Cloudflare' }], seo: null };
const HASH = createHash('sha256').update(sorted(RESULT)).digest('hex');

const anchorTx = (
  overrides: Partial<ChainTransaction> = {},
  payload = `sitelenz:v1:${HASH}`,
): ChainTransaction => ({
  txHash: TX,
  status: 'finalized',
  sender: A,
  transactionType: 'registerData',
  registeredDataHex: Buffer.from(payload).toString('hex'),
  ...overrides,
});

const storedJob = (overrides: Partial<AnalyzeJob> = {}) =>
  ({
    id: 'job1',
    result: RESULT,
    paymentNetwork: null,
    payerIdentityProvider: null,
    anchorStatus: 'anchored',
    reportHash: HASH,
    anchorTxHash: TX,
    ...overrides,
  }) as unknown as AnalyzeJob;

interface Given {
  job?: AnalyzeJob | null;
  tx?: ChainTransaction;
  agent?: Record<string, unknown>;
}

function setup(given: Given = {}) {
  const job = 'job' in given ? given.job : storedJob();
  // `tx: undefined` stands for a hash the node does not know.
  const tx = 'tx' in given ? given.tx : anchorTx();
  const { agent = {} } = given;
  const config = {
    concordium: {
      sitelenzAccount: A,
      agentTokenId: '1597',
      registryNetwork: 'testnet',
      explorerBase: 'https://explorer',
    },
  } as unknown as AppConfigService;
  const prisma = {
    analyzeJob: { findUnique: () => Promise.resolve(job) },
  } as unknown as PrismaService;
  const chain = { getTransaction: jest.fn(() => Promise.resolve(tx)) };
  const registry = {
    agentOf: jest.fn(() =>
      Promise.resolve({
        network: 'testnet',
        owner_account: A,
        status: 'Active',
        ...agent,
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
const held = (content: object = RESULT) => ({
  ...content,
  proof: { anchorTxHash: TX, reportHash: HASH, anchorStatus: 'anchored' },
});

describe('ProofVerificationService', () => {
  it('stored report: valid', async () => {
    const { service } = setup();
    await expect(service.verifyStored('job1')).resolves.toEqual({
      valid: true,
      reasons: [],
      reportHash: HASH,
      anchorTxHash: TX,
      explorerUrl: `https://explorer/transaction/${TX}`,
      agent: { tokenId: '1597', registry: '<12802,0>', network: 'testnet' },
    });
  });

  it('submitted report: valid, whatever the order of its keys', async () => {
    const { service } = setup({ job: null });
    const { proof, seo, technologies } = {
      ...held(),
    } as ReturnType<typeof held> & typeof RESULT;
    await expect(
      service.verifySubmitted({ proof, seo, technologies }),
    ).resolves.toMatchObject({ valid: true });
  });

  it.each([
    ['a changed value', { ...RESULT, technologies: [{ name: 'Other' }] }],
    ['an added field', { ...RESULT, extra: 1 }],
    ['a removed field', { technologies: RESULT.technologies }],
  ])('tampered report with %s: invalid', async (_label, content) => {
    const { service } = setup();
    await expect(service.verifySubmitted(held(content))).resolves.toMatchObject(
      { valid: false, reasons: ['report_hash_mismatch'] },
    );
  });

  it('ignores the hash a proof block claims', async () => {
    const { service } = setup();
    const report = held({ ...RESULT, extra: 1 });
    report.proof.reportHash = HASH;
    await expect(service.verifySubmitted(report)).resolves.toMatchObject({
      valid: false,
    });
  });

  it.each([
    ['another sender', { tx: anchorTx({ sender: 'someone' }) }, 'wrong_sender'],
    ['other data', { tx: anchorTx({}, 'hello') }, 'not_a_sitelenz_anchor'],
    [
      'a transfer',
      {
        tx: anchorTx({
          transactionType: 'transfer',
          registeredDataHex: undefined,
        }),
      },
      'not_a_data_registration',
    ],
    [
      'a transaction not yet final',
      { tx: anchorTx({ status: 'committed' }) },
      'anchor_not_final',
    ],
    [
      'an unknown transaction',
      { tx: undefined },
      'anchor_transaction_not_found',
    ],
    ['an inactive agent', { agent: { status: 'Revoked' } }, 'agent_not_active'],
    [
      'an agent owned by someone else',
      { agent: { owner_account: 'someone' } },
      'agent_not_owned_by_sender',
    ],
    [
      'a registry answer for another network',
      { agent: { network: 'mainnet' } },
      'agent_check_unavailable',
    ],
  ])('%s: invalid', async (_label, given, reason) => {
    const { service } = setup(given);
    const verdict = await service.verifyStored('job1');
    expect(verdict.valid).toBe(false);
    expect(verdict.reasons).toContain(reason);
  });

  it.each([
    ['pending', 'anchor_pending'],
    ['failed', 'anchor_failed'],
  ] as const)(
    'anchor %s: invalid, without asking the chain',
    async (s, why) => {
      const { service, chain } = setup({
        job: storedJob({ anchorStatus: s }),
      });
      await expect(service.verifyStored('job1')).resolves.toMatchObject({
        valid: false,
        reasons: [why],
      });
      expect(chain.getTransaction).not.toHaveBeenCalled();
    },
  );

  it('a job never anchored: invalid', async () => {
    const { service } = setup({ job: storedJob({ anchorStatus: null }) });
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      valid: false,
      reasons: ['not_anchored'],
    });
  });

  it('an unknown job: 404', async () => {
    const { service } = setup({ job: null });
    await expect(service.verifyStored('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('a node that cannot be reached is never a pass', async () => {
    const { service, chain } = setup();
    chain.getTransaction.mockRejectedValue(new Error('down'));
    await expect(service.verifyStored('job1')).resolves.toMatchObject({
      valid: false,
      reasons: ['node_unavailable'],
    });
  });

  it.each([
    ['nothing', undefined, 'not_a_report'],
    ['a list', [], 'not_a_report'],
    ['no proof', RESULT, 'no_anchor_transaction_in_proof'],
    [
      'a malformed hash',
      { proof: { anchorTxHash: 'abc' } },
      'no_anchor_transaction_in_proof',
    ],
  ])('submitting %s: invalid', async (_label, body, reason) => {
    const { service, chain } = setup();
    await expect(service.verifySubmitted(body)).resolves.toMatchObject({
      valid: false,
      reasons: [reason],
    });
    expect(chain.getTransaction).not.toHaveBeenCalled();
  });
});
