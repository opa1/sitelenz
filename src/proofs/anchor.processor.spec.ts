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
    ...overrides,
  }) as AnalyzeJob;

const registered: ChainTransaction = {
  txHash: 'tx1',
  status: 'finalized',
  transactionType: 'registerData',
};

function setup(stored: AnalyzeJob | null, hash = HASH) {
  const writes: Record<string, unknown>[] = [];
  const write = jest.fn(({ data }: { data: Record<string, unknown> }) => {
    writes.push(data);
    return Promise.resolve({ count: 1 });
  });
  const prisma = {
    analyzeJob: {
      findUnique: jest.fn(() => Promise.resolve(stored)),
      update: write,
      updateMany: write,
    },
  };
  const chain = {
    submitRegisterData: jest.fn((_payload: string) =>
      Promise.resolve({ txHash: 'tx1' }),
    ),
    waitForFinalization: jest.fn(() => Promise.resolve({})),
    getTransaction: jest.fn((): Promise<ChainTransaction | undefined> =>
      Promise.resolve(registered),
    ),
  };
  const processor = new ReportAnchorProcessor(
    prisma as unknown as PrismaService,
    chain as unknown as ConcordiumClientAdapter,
    { hash: () => Promise.resolve(hash) } as unknown as ReportHashService,
  );
  return { processor, chain, writes };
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

  it('marks the anchor failed only after the last attempt', async () => {
    const { processor, writes } = setup(row());
    await processor.onFailed(queued({}, { made: 7, of: 8 }), new Error('x'));
    expect(writes).toEqual([]);
    await processor.onFailed(queued({}, { made: 8, of: 8 }), new Error('x'));
    expect(writes).toEqual([{ anchorStatus: 'failed' }]);
  });
});
