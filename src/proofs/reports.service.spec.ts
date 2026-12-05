import type { AnalyzeJob } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { AppConfigService } from '../config';
import {
  ANCHOR_ATTEMPTS,
  ReportsService,
  type AnchorJobData,
} from './reports.service';

function setup(agentTokenId = '1597') {
  const prisma = {
    analyzeJob: { updateMany: jest.fn(() => Promise.resolve({ count: 1 })) },
  };
  const queue = {
    add: jest.fn(() => Promise.resolve()),
    remove: jest.fn(() => Promise.resolve(0)),
  };
  const service = new ReportsService(
    prisma as unknown as PrismaService,
    {
      concordium: {
        agentTokenId,
        registryNetwork: 'testnet',
        explorerBase: 'https://ccdexplorer.io/testnet',
      },
    } as unknown as AppConfigService,
    queue as unknown as Queue<AnchorJobData>,
  );
  return { service, prisma, queue };
}

const statuses = (update: jest.Mock) =>
  update.mock.calls.map(
    (call: [{ data: { anchorStatus: string } }]) => call[0].data.anchorStatus,
  );

const job = (overrides: Partial<AnalyzeJob> = {}) =>
  ({
    result: { technologies: [] },
    paymentNetwork: null,
    payerIdentityProvider: null,
    anchorStatus: null,
    reportHash: null,
    anchorTxHash: null,
    ...overrides,
  }) as AnalyzeJob;

describe('ReportsService.requestAnchor', () => {
  it('marks the job pending and queues it under its id, with retries', async () => {
    const { service, prisma, queue } = setup();
    await service.enqueue('job1');

    expect(statuses(prisma.analyzeJob.updateMany)).toEqual(['pending']);
    expect(queue.add).toHaveBeenCalledWith(
      'anchor-report',
      { analyzeJobId: 'job1' },
      {
        jobId: 'job1',
        attempts: ANCHOR_ATTEMPTS,
        backoff: { type: 'exponential', delay: 30_000 },
      },
    );
  });

  it('removes an earlier queue job, so a failed anchor can be queued again', async () => {
    const { service, queue } = setup();
    await service.enqueue('job1');
    expect(queue.remove).toHaveBeenCalledWith('job1');
    expect(queue.remove.mock.invocationCallOrder[0]).toBeLessThan(
      queue.add.mock.invocationCallOrder[0],
    );
  });

  it('marks the anchor failed when it cannot be queued', async () => {
    const { service, prisma, queue } = setup();
    queue.add.mockRejectedValue(new Error('redis down'));
    await expect(service.enqueue('job1')).rejects.toThrow('redis down');
    expect(statuses(prisma.analyzeJob.updateMany)).toEqual([
      'pending',
      'failed',
    ]);
  });

  it.each([
    ['the queue', (s: ReturnType<typeof setup>) => s.queue.add],
    [
      'the database',
      (s: ReturnType<typeof setup>) => s.prisma.analyzeJob.updateMany,
    ],
  ])('returns at once and never throws when %s fails', async (_l, pick) => {
    const built = setup();
    pick(built).mockRejectedValue(new Error('down'));
    expect(built.service.requestAnchor('job1')).toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));
  });

  it('does not wait for a queue that hangs', () => {
    const { service, queue } = setup();
    queue.remove.mockReturnValue(new Promise(() => undefined));
    expect(service.requestAnchor('job1')).toBeUndefined();
  });
});

describe('ReportsService.present', () => {
  it('adds no proof block to a job that was never queued (older jobs)', () => {
    const { service } = setup();
    const old = job();
    expect(service.present(old)).toBe(old.result);
  });

  it('adds the proof block', () => {
    const { service } = setup();
    expect(
      service.present(
        job({
          anchorStatus: 'anchored',
          reportHash: 'h',
          anchorTxHash: 'tx',
          anchoredAt: new Date('2026-12-01T16:00:00Z'),
        }),
      ),
    ).toEqual({
      technologies: [],
      proof: {
        reportHash: 'h',
        anchorStatus: 'anchored',
        anchorTxHash: 'tx',
        anchoredAt: '2026-12-01T16:00:00.000Z',
        explorerUrl: 'https://ccdexplorer.io/testnet/transaction/tx',
        agent: { tokenId: '1597', registry: '<12802,0>', network: 'testnet' },
      },
    });
  });

  it('shows a pending anchor without a link, and no token id when unset', () => {
    const { service } = setup('');
    expect(
      service.present(job({ anchorStatus: 'pending' })).proof,
    ).toMatchObject({
      anchorStatus: 'pending',
      anchorTxHash: null,
      anchoredAt: null,
      explorerUrl: null,
      agent: { tokenId: null },
    });
  });
});
