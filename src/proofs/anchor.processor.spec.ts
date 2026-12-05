import type { AnalyzeJob } from '@prisma/client';
import type { Job } from 'bullmq';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { ConcordiumClientAdapter } from '../concordium/concordium-client.adapter';
import type { ChainTransaction } from '../concordium/concordium.types';
import {
  ANCHOR_RESUBMIT_AFTER_MS,
  ReportAnchorProcessor,
} from './anchor.processor';
import type { ReportHashService } from './report-hash.service';
import type { AnchorJobData } from './reports.service';

// Jest cannot load the real adapter (see 02-ARCHITECTURE, Testing approach).
jest.mock('../concordium/concordium-client.adapter', () => ({
  ConcordiumClientAdapter: class ConcordiumClientAdapter {},
  REGISTER_DATA_MAX_BYTES: 256,
}));

const HASH = 'a'.repeat(64);

const row = (overrides: Partial<AnalyzeJob> = {}) =>
  ({
    id: 'job1',
    status: 'completed',
    result: { technologies: [] },
    paymentNetwork: null,
    payerIdentityProvider: null,
    anchorStatus: 'pending',
    reportHash: null,
    anchorTxHash: null,
    anchoredAt: null,
    ...overrides,
  }) as AnalyzeJob;

const registered: ChainTransaction = {
  txHash: 'tx1',
  status: 'finalized',
  transactionType: 'registerData',
};

/** Another job holding the same hash, when there is one. */
interface Shared {
  id: string;
  anchorTxHash: string;
  anchorStatus: 'pending' | 'anchored';
  anchoredAt: Date | null;
}

function setup(
  stored: AnalyzeJob | null,
  hash = HASH,
  shared: Shared | null = null,
) {
  const writes: Record<string, unknown>[] = [];
  const write = jest.fn(({ data }: { data: Record<string, unknown> }) => {
    writes.push(data);
    return Promise.resolve({ count: 1 });
  });
  const order: string[] = [];
  const prisma: Record<string, unknown> = {
    // The lock and everything under it run inside one transaction.
    $transaction: jest.fn(async (fn: (db: unknown) => Promise<unknown>) => {
      order.push('begin');
      const result = await fn(prisma);
      order.push('commit');
      return result;
    }),
    $executeRaw: jest.fn(() => {
      order.push('lock');
      return Promise.resolve(1);
    }),
    analyzeJob: {
      findUnique: jest.fn(() => Promise.resolve(stored)),
      findFirst: jest.fn(() => Promise.resolve(shared)),
      update: write,
      updateMany: write,
    },
  };
  const chain = {
    submitRegisterData: jest.fn((_payload: string) =>
      Promise.resolve({ txHash: 'tx1' }),
    ),
    waitForFinalization: jest.fn(() => Promise.resolve({})),
    getTransaction: jest.fn(
      (_tx?: string): Promise<ChainTransaction | undefined> =>
        Promise.resolve(registered),
    ),
  };
  const processor = new ReportAnchorProcessor(
    prisma as unknown as PrismaService,
    chain as unknown as ConcordiumClientAdapter,
    { hash: () => Promise.resolve(hash) } as unknown as ReportHashService,
  );
  return {
    processor,
    chain,
    writes,
    prisma: prisma as never as typeof prisma & {
      analyzeJob: { findFirst: jest.Mock };
    },
    order,
  };
}

const queued = (
  data: Partial<AnchorJobData> = {},
  attempts = { made: 1, of: 8 },
) =>
  ({
    data: { analyzeJobId: 'job1', ...data },
    attemptsMade: attempts.made,
    opts: { attempts: attempts.of },
    updateData: jest.fn(() => Promise.resolve()),
  }) as unknown as Job<AnchorJobData>;

/** The anchor columns are all this processor may ever write. */
const ANCHOR_COLUMNS = [
  'reportHash',
  'anchorTxHash',
  'anchorStatus',
  'anchoredAt',
];

describe('ReportAnchorProcessor', () => {
  it('registers sitelenz:v1:<hash>, waits, and stores the anchor', async () => {
    const { processor, chain, writes } = setup(row());
    const job = queued();
    await processor.process(job);

    expect(chain.submitRegisterData).toHaveBeenCalledWith(
      `sitelenz:v1:${HASH}`,
    );
    expect(chain.waitForFinalization).toHaveBeenCalledWith('tx1', 60_000);
    expect(writes).toEqual([
      { reportHash: HASH, anchorTxHash: 'tx1', anchorStatus: 'pending' },
      { anchorStatus: 'anchored', anchoredAt: expect.any(Date) as Date },
    ]);
    expect(job).toHaveProperty('updateData.mock.calls.length', 1);
  });

  it('refuses a payload of 256 bytes or more', async () => {
    const { processor, chain } = setup(row(), 'a'.repeat(244));
    await expect(processor.process(queued())).rejects.toThrow(
      'Anchor payload is 256 bytes',
    );
    expect(chain.submitRegisterData).not.toHaveBeenCalled();
  });

  it.each([
    [
      'submitting fails',
      (c: ReturnType<typeof setup>['chain']) =>
        c.submitRegisterData.mockRejectedValue(new Error('node down')),
    ],
    [
      'finalization times out',
      (c: ReturnType<typeof setup>['chain']) =>
        c.waitForFinalization.mockRejectedValue(new Error('timeout')),
    ],
    [
      'the transaction is rejected on chain',
      (c: ReturnType<typeof setup>['chain']) =>
        c.getTransaction.mockResolvedValue({
          ...registered,
          transactionType: 'failed',
        }),
    ],
  ])(
    'throws, to be retried, when %s, touching only anchor columns',
    async (_label, breakIt) => {
      const { processor, chain, writes } = setup(row());
      breakIt(chain);
      await expect(processor.process(queued())).rejects.toThrow();
      expect(writes.flatMap((data) => Object.keys(data))).not.toContain(
        'status',
      );
      for (const data of writes) {
        expect(ANCHOR_COLUMNS).toEqual(
          expect.arrayContaining(Object.keys(data)),
        );
        expect(data.anchorStatus).not.toBe('anchored');
      }
    },
  );

  const sent = () => row({ reportHash: HASH, anchorTxHash: 'tx1' });

  it('waits for the transaction an earlier attempt sent, without sending again', async () => {
    const { processor, chain, writes } = setup(sent());
    await processor.process(queued({ submittedAt: Date.now() }));
    expect(chain.submitRegisterData).not.toHaveBeenCalled();
    expect(writes.at(-1)).toMatchObject({ anchorStatus: 'anchored' });
  });

  it('does not send again while an unknown transaction can still be included', async () => {
    const { processor, chain } = setup(sent());
    chain.getTransaction.mockResolvedValue(undefined);
    chain.waitForFinalization.mockRejectedValue(new Error('timeout'));
    await expect(
      processor.process(queued({ submittedAt: Date.now() })),
    ).rejects.toThrow('timeout');
    expect(chain.submitRegisterData).not.toHaveBeenCalled();
  });

  it.each([
    ['it expired unseen', undefined, Date.now() - ANCHOR_RESUBMIT_AFTER_MS - 1],
    [
      'it was rejected',
      { ...registered, transactionType: 'failed' },
      Date.now(),
    ],
  ])('sends again when %s', async (_label, found, submittedAt) => {
    const { processor, chain } = setup(sent());
    chain.getTransaction.mockResolvedValueOnce(found);
    await processor.process(queued({ submittedAt }));
    expect(chain.submitRegisterData).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['already anchored', row({ anchorStatus: 'anchored' })],
    ['not completed', row({ status: 'failed' })],
    ['gone', null],
  ])('does nothing for a job that is %s', async (_label, stored) => {
    const { processor, chain, writes } = setup(stored);
    await processor.process(queued());
    expect(chain.submitRegisterData).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  describe('the same hash again', () => {
    const FIRST = new Date('2026-12-01T16:00:00Z');
    const anchored: Shared = {
      id: 'job0',
      anchorTxHash: 'tx0',
      anchorStatus: 'anchored',
      anchoredAt: FIRST,
    };

    it('reuses a final anchor: no transaction, the first time kept', async () => {
      const { processor, chain, writes } = setup(row(), HASH, anchored);
      await processor.process(queued());

      expect(chain.submitRegisterData).not.toHaveBeenCalled();
      expect(chain.waitForFinalization).not.toHaveBeenCalled();
      expect(writes).toEqual([
        {
          reportHash: HASH,
          anchorTxHash: 'tx0',
          anchorStatus: 'anchored',
          anchoredAt: FIRST,
        },
      ]);
    });

    it('shares a pending anchor and waits for it, without a new transaction', async () => {
      const pending: Shared = {
        ...anchored,
        anchorStatus: 'pending',
        anchoredAt: null,
      };
      const { processor, chain, writes } = setup(row(), HASH, pending);
      await processor.process(queued());

      expect(chain.submitRegisterData).not.toHaveBeenCalled();
      expect(chain.waitForFinalization).toHaveBeenCalledWith('tx0', 60_000);
      expect(writes[0]).toMatchObject({
        anchorTxHash: 'tx0',
        anchorStatus: 'pending',
      });
      expect(writes.at(-1)).toMatchObject({ anchorStatus: 'anchored' });
    });

    it('asks only about other jobs, and only anchors that are pending or final', async () => {
      const { processor, prisma } = setup(row(), HASH, anchored);
      await processor.process(queued());
      expect(prisma.analyzeJob.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: { not: 'job1' },
            reportHash: HASH,
            anchorTxHash: { not: null },
            anchorStatus: { in: ['pending', 'anchored'] },
          },
        }),
      );
    });

    it('does not share an anchor that was rejected on chain: sends its own', async () => {
      const { processor, chain } = setup(row(), HASH, anchored);
      chain.getTransaction.mockImplementation((tx: string) =>
        Promise.resolve(
          tx === 'tx0'
            ? {
                txHash: 'tx0',
                status: 'finalized',
                transactionType: 'transfer',
              }
            : registered,
        ),
      );
      await processor.process(queued());
      expect(chain.submitRegisterData).toHaveBeenCalledTimes(1);
    });

    it('never picks again the transaction it has just given up on', async () => {
      const { processor, chain, prisma } = setup(
        row({ reportHash: HASH, anchorTxHash: 'old' }),
        HASH,
        null,
      );
      chain.getTransaction.mockImplementation((tx: string) =>
        Promise.resolve(
          tx === 'old'
            ? {
                txHash: 'old',
                status: 'finalized',
                transactionType: 'transfer',
              }
            : registered,
        ),
      );
      await processor.process(queued());
      expect(prisma.analyzeJob.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            anchorTxHash: { not: 'old' },
          }) as unknown,
        }),
      );
      expect(chain.submitRegisterData).toHaveBeenCalledTimes(1);
    });

    it('starts the wait for a shared pending anchor now, not at the epoch', async () => {
      const pending: Shared = {
        ...anchored,
        anchorStatus: 'pending',
        anchoredAt: null,
      };
      const { processor } = setup(row(), HASH, pending);
      const job = queued();
      const before = Date.now();
      await processor.process(job);
      const calls = (job.updateData as unknown as jest.Mock).mock
        .calls as Array<[{ submittedAt: number }]>;
      expect(calls[0][0].submittedAt).toBeGreaterThanOrEqual(before);
    });

    it('looks up and sends under one lock on the hash, in one transaction', async () => {
      const { processor, order, chain } = setup(row(), HASH, null);
      chain.submitRegisterData.mockImplementation(() => {
        order.push('send');
        return Promise.resolve({ txHash: 'tx1' });
      });
      await processor.process(queued());
      expect(order.slice(0, 4)).toEqual(['begin', 'lock', 'send', 'commit']);
    });

    it("two workers with the same hash: the second finds the first one's anchor", async () => {
      // The lock serialises them: after the first commits, the second's lookup sees it.
      const { processor, chain } = setup(row(), HASH, {
        id: 'job0',
        anchorTxHash: 'tx0',
        anchorStatus: 'pending',
        anchoredAt: null,
      });
      await processor.process(queued());
      expect(chain.submitRegisterData).not.toHaveBeenCalled();
    });

    it('sends a new transaction when no other job has the hash', async () => {
      const { processor, chain } = setup(row(), HASH, null);
      await processor.process(queued());
      expect(chain.submitRegisterData).toHaveBeenCalledTimes(1);
    });

    it("keeps the job's own earlier transaction rather than another's", async () => {
      const { processor, chain, prisma } = setup(
        row({ reportHash: HASH, anchorTxHash: 'tx1' }),
        HASH,
        anchored,
      );
      await processor.process(queued({ submittedAt: Date.now() }));
      expect(prisma.analyzeJob.findFirst).not.toHaveBeenCalled();
      expect(chain.submitRegisterData).not.toHaveBeenCalled();
    });
  });

  it('marks the anchor failed only after the last attempt', async () => {
    const { processor, writes } = setup(row());
    await processor.onFailed(queued({}, { made: 7, of: 8 }), new Error('x'));
    expect(writes).toEqual([]);
    await processor.onFailed(queued({}, { made: 8, of: 8 }), new Error('x'));
    expect(writes).toEqual([{ anchorStatus: 'failed' }]);
  });
});
