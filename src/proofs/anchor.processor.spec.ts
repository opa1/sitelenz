import type { AnalyzeJob } from '@prisma/client';
import type { Job } from 'bullmq';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { ConcordiumClientAdapter } from '../concordium/concordium-client.adapter';
import type { ChainTransaction } from '../concordium/concordium.types';
import {
  ANCHOR_CLAIM_STALE_MS,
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
  /** Another job that has claimed the hash and is sending, if any. */
  sending: { id: string } | null = null,
  /** The longest a database transaction may run before it is closed. */
  txTimeoutMs = Infinity,
) {
  const writes: Record<string, unknown>[] = [];
  const write = jest.fn(({ data }: { data: Record<string, unknown> }) => {
    writes.push(data);
    return Promise.resolve({ count: 1 });
  });
  const order: string[] = [];
  const state = { insideTx: false, closedTx: 0 };
  const prisma: Record<string, unknown> = {
    // The lock and the claim run inside one transaction, like Prisma's: one
    // that runs past its timeout is closed and its work is lost.
    $transaction: jest.fn(async (fn: (db: unknown) => Promise<unknown>) => {
      order.push('begin');
      state.insideTx = true;
      let timer: NodeJS.Timeout | undefined;
      const closed = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          state.closedTx++;
          reject(new Error('Transaction already closed: timeout'));
        }, txTimeoutMs);
      });
      try {
        const result = await Promise.race([fn(prisma), closed]);
        order.push('commit');
        return result;
      } finally {
        state.insideTx = false;
        clearTimeout(timer);
      }
    }),
    $executeRaw: jest.fn(() => {
      order.push('lock');
      return Promise.resolve(1);
    }),
    analyzeJob: {
      findUnique: jest.fn(() => Promise.resolve(stored)),
      // The claim lookup asks for rows with no transaction yet.
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { anchorTxHash: null | { notIn?: string[] } };
        }) => {
          if (where.anchorTxHash === null) return Promise.resolve(sending);
          // Like the database: a transaction in notIn is not returned.
          const out = where.anchorTxHash.notIn ?? [];
          return Promise.resolve(
            shared && !out.includes(shared.anchorTxHash) ? shared : null,
          );
        },
      ),
      update: write,
      updateMany: write,
    },
  };
  const chain = {
    submitRegisterData: jest.fn((_payload: string) => {
      order.push(state.insideTx ? 'send-inside-tx' : 'send');
      return Promise.resolve({ txHash: 'tx1' });
    }),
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
    state,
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
      // the claim, then the transaction, then the proof
      { reportHash: HASH, anchorStatus: 'pending' },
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
            anchorTxHash: { not: null, notIn: [] },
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
            anchorTxHash: { not: null, notIn: ['old'] },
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

    it('looks up and claims under one lock; the chain send is outside the transaction', async () => {
      const { processor, order, state } = setup(row(), HASH, null);
      await processor.process(queued());
      expect(order.slice(0, 4)).toEqual(['begin', 'lock', 'commit', 'send']);
      expect(order).not.toContain('send-inside-tx');
      expect(state.insideTx).toBe(false);
    });

    it('a send slower than the transaction timeout neither rolls back nor sends twice', async () => {
      // The transaction is closed after 20 ms; the send takes 150 ms.
      const { processor, chain, state, writes } = setup(
        row(),
        HASH,
        null,
        null,
        20,
      );
      chain.submitRegisterData.mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ txHash: 'tx1' }), 150),
          ),
      );
      await processor.process(queued());
      expect(state.closedTx).toBe(0);
      expect(chain.submitRegisterData).toHaveBeenCalledTimes(1);
      // The transaction hash was stored: a retry finds it and does not send.
      expect(writes).toContainEqual({
        reportHash: HASH,
        anchorTxHash: 'tx1',
        anchorStatus: 'pending',
      });
    });

    it('another worker is sending this hash: waits for a retry, sends nothing', async () => {
      const { processor, chain } = setup(row(), HASH, null, { id: 'job0' });
      await expect(processor.process(queued())).rejects.toThrow(
        /Job job0 is sending/,
      );
      expect(chain.submitRegisterData).not.toHaveBeenCalled();
    });

    it('only a fresh claim counts: the lookup ignores claims older than the stale limit', async () => {
      const { processor, prisma } = setup(row(), HASH, null, null);
      await processor.process(queued());
      const calls = prisma.analyzeJob.findFirst.mock.calls as Array<
        [{ where: { anchorTxHash: unknown; updatedAt?: { gt: Date } } }]
      >;
      const claim = calls.find(([a]) => a.where.anchorTxHash === null)?.[0];
      const age = Date.now() - (claim?.where.updatedAt?.gt.getTime() ?? 0);
      expect(age).toBeGreaterThan(ANCHOR_CLAIM_STALE_MS - 5_000);
      expect(age).toBeLessThan(ANCHOR_CLAIM_STALE_MS + 5_000);
    });

    it('a send that fails releases the claim', async () => {
      const { processor, chain, writes } = setup(row(), HASH, null);
      chain.submitRegisterData.mockRejectedValue(new Error('429'));
      await expect(processor.process(queued())).rejects.toThrow('429');
      expect(writes.at(-1)).toEqual({ reportHash: null });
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
