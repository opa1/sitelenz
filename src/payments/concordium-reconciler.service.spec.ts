import type { ConcordiumPayment } from '@prisma/client';
import type { BaseAnalyzeController } from '../analyze/base-analyze.controller';
import type { ConcordiumClientAdapter } from '../concordium/concordium-client.adapter';
import type { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import type { ChainTransaction } from '../concordium/concordium.types';
import {
  ConcordiumReconcilerService,
  EXPIRY_GRACE_MS,
  RECONCILE_INTERVAL_MS,
} from './concordium-reconciler.service';

// Jest cannot load the real adapter (see 02-ARCHITECTURE, Testing approach).
jest.mock('../concordium/concordium-client.adapter', () => ({
  ConcordiumClientAdapter: class ConcordiumClientAdapter {},
}));

const payment = (
  overrides: Partial<ConcordiumPayment> = {},
): ConcordiumPayment => ({
  txHash: 'tx1',
  network: 'ccd:test',
  payer: 'payer',
  endpoint: 'technology',
  url: 'https://example.com/',
  webhookUrl: 'https://hook.example.com/',
  offer: { asset: 'CCD', amount: '200000', payTo: 'account-a' },
  expiresAt: new Date(Date.now() + 60_000),
  status: 'pending',
  analyzeJobId: null,
  failureReason: null,
  statusTokenHash: null,
  payerIdentityProvider: null,
  lastCheckedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const finalized: ChainTransaction = {
  txHash: 'tx1',
  status: 'finalized',
  sender: 'payer',
  transactionType: 'transfer',
  transfer: { to: 'account-a', amountMicroCcd: '200000' },
};

function setup(...payments: ConcordiumPayment[]) {
  const store = {
    pending: jest.fn(() => Promise.resolve(payments)),
    touch: jest.fn(() => Promise.resolve()),
    markFailed: jest.fn(() => Promise.resolve()),
  };
  const chain = {
    getTransaction: jest.fn<Promise<ChainTransaction | undefined>, [string]>(
      () => Promise.resolve(finalized),
    ),
  };
  const jobs = {
    createPaidJob: jest.fn(() => Promise.resolve({ analyzeJobId: 'job1' })),
  };
  const reconciler = new ConcordiumReconcilerService(
    store as unknown as ConcordiumPaymentStore,
    chain as unknown as ConcordiumClientAdapter,
    jobs as unknown as BaseAnalyzeController,
  );
  return { reconciler, store, chain, jobs };
}

describe('ConcordiumReconcilerService', () => {
  afterEach(() => jest.useRealTimers());

  it('creates the job for a finalized payment that matches the offer', async () => {
    const { reconciler, store, jobs } = setup(payment());
    await reconciler.reconcile();

    expect(jobs.createPaidJob).toHaveBeenCalledWith({
      txHash: 'tx1',
      network: 'ccd:test',
      payer: 'payer',
      endpoint: 'technology',
      url: 'https://example.com/',
      webhookUrl: 'https://hook.example.com/',
      payerIdentityProvider: null,
    });
    expect(store.markFailed).not.toHaveBeenCalled();
  });

  it('only finishes queueing when the job already exists', async () => {
    const { reconciler, chain, jobs } = setup(
      payment({ analyzeJobId: 'job1' }),
    );
    await reconciler.reconcile();
    expect(chain.getTransaction).not.toHaveBeenCalled();
    expect(jobs.createPaidJob).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['transaction_failed_on_chain', { transactionType: 'failed' }],
    ['sender_mismatch', { sender: 'someone-else' }],
    [
      'recipient_mismatch',
      { transfer: { to: 'account-b', amountMicroCcd: '200000' } },
    ],
    ['amount_mismatch', { transfer: { to: 'account-a', amountMicroCcd: '1' } }],
  ])('marks a finalized transaction failed: %s', async (reason, change) => {
    const { reconciler, store, chain, jobs } = setup(payment());
    chain.getTransaction.mockResolvedValue({ ...finalized, ...change });
    await reconciler.reconcile();

    expect(store.markFailed).toHaveBeenCalledWith('tx1', reason);
    expect(jobs.createPaidJob).not.toHaveBeenCalled();
  });

  it.each([['received' as const], ['committed' as const]])(
    'waits while the transaction is only %s',
    async (status) => {
      const { reconciler, store, chain, jobs } = setup(payment());
      chain.getTransaction.mockResolvedValue({ ...finalized, status });
      await reconciler.reconcile();

      expect(store.touch).toHaveBeenCalledWith('tx1');
      expect(store.markFailed).not.toHaveBeenCalled();
      expect(jobs.createPaidJob).not.toHaveBeenCalled();
    },
  );

  it('keeps an unknown hash pending until its expiry plus grace', async () => {
    const { reconciler, store, chain } = setup(
      payment({ expiresAt: new Date(Date.now() - EXPIRY_GRACE_MS + 5_000) }),
    );
    chain.getTransaction.mockResolvedValue(undefined);
    await reconciler.reconcile();
    expect(store.markFailed).not.toHaveBeenCalled();
    expect(store.touch).toHaveBeenCalledWith('tx1');
  });

  it('fails an unknown hash after its expiry plus grace', async () => {
    const { reconciler, store, chain } = setup(
      payment({ expiresAt: new Date(Date.now() - EXPIRY_GRACE_MS - 5_000) }),
    );
    chain.getTransaction.mockResolvedValue(undefined);
    await reconciler.reconcile();
    expect(store.markFailed).toHaveBeenCalledWith(
      'tx1',
      'expired_without_inclusion',
    );
  });

  it('never fails a payment because the node is unreachable', async () => {
    const expired = payment({ expiresAt: new Date(0) });
    const { reconciler, store, chain } = setup(expired);
    chain.getTransaction.mockRejectedValue(new Error('unavailable'));
    await reconciler.reconcile();
    expect(store.markFailed).not.toHaveBeenCalled();
    expect(store.touch).toHaveBeenCalledWith('tx1');
  });

  it('leaves a non-CCD payment for a person to check', async () => {
    const { reconciler, store, jobs } = setup(
      payment({ offer: { asset: 'USDR', amount: '1', payTo: 'account-a' } }),
    );
    await reconciler.reconcile();
    expect(store.markFailed).not.toHaveBeenCalled();
    expect(jobs.createPaidJob).not.toHaveBeenCalled();
  });

  it('carries on after one payment cannot be reconciled', async () => {
    const { reconciler, jobs } = setup(payment(), payment({ txHash: 'tx2' }));
    jobs.createPaidJob.mockRejectedValueOnce(new Error('db down'));
    await reconciler.reconcile();
    expect(jobs.createPaidJob).toHaveBeenCalledTimes(2);
  });

  it('runs at startup, then on a schedule, until destroyed', async () => {
    jest.useFakeTimers();
    const { reconciler, store } = setup();
    reconciler.onModuleInit();
    expect(store.pending).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(RECONCILE_INTERVAL_MS);
    expect(store.pending).toHaveBeenCalledTimes(2);
    reconciler.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(RECONCILE_INTERVAL_MS * 2);
    expect(store.pending).toHaveBeenCalledTimes(2);
  });

  it('does not overlap passes', async () => {
    const { reconciler, store } = setup(payment());
    await Promise.all([reconciler.reconcile(), reconciler.reconcile()]);
    expect(store.pending).toHaveBeenCalledTimes(1);
  });
});
