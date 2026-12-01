import type { Queue } from 'bullmq';
import type { FastifyRequest } from 'fastify';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { UrlValidatorService } from '../common/utils/url-validator.service';
import type { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import { setPaymentRecord } from '../x402/payment-record';
import { setValidatedNormalizedUrl } from '../x402/validated-url';
import type { AnalyzeJobData } from './analyze-job.interface';
import { BaseAnalyzeController } from './base-analyze.controller';

function setup() {
  const create = jest.fn(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({ ...data, createdAt: new Date() }),
  );
  const queue = { add: jest.fn() } as unknown as Queue<AnalyzeJobData>;
  const controller = new BaseAnalyzeController(
    { analyzeJob: { create } } as unknown as PrismaService,
    {} as UrlValidatorService,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
    queue,
  );
  const req = {} as FastifyRequest;
  setValidatedNormalizedUrl(req, 'https://example.com/');
  const run = () =>
    controller.createJob({
      url: 'https://example.com',
      endpoint: 'technology',
      req,
    });
  return { create, req, run };
}

describe('BaseAnalyzeController.createJob payment persistence', () => {
  it('stores the payment record the guard attached', async () => {
    const { create, req, run } = setup();
    setPaymentRecord(req, {
      paymentNetwork: 'ccd:test',
      payerAccount: 'payer',
      paymentTxHash: 'tx',
    });
    await run();
    expect(create.mock.calls[0][0].data).toMatchObject({
      paymentNetwork: 'ccd:test',
      payerAccount: 'payer',
      paymentTxHash: 'tx',
    });
  });

  it('writes no payment columns without a record (flag off)', async () => {
    const { create, run } = setup();
    await run();
    const { data } = create.mock.calls[0][0];
    expect(data).not.toHaveProperty('paymentNetwork');
    expect(data).not.toHaveProperty('payerAccount');
    expect(data).not.toHaveProperty('paymentTxHash');
  });
});

describe('BaseAnalyzeController.createPaidJob', () => {
  const params = {
    txHash: 'tx1',
    network: 'ccd:test',
    payer: 'payer',
    endpoint: 'technology',
    url: 'https://example.com/',
    webhookUrl: null,
  };

  function paid(status: 'queued' | 'completed' = 'queued') {
    const job = {
      id: 'job1',
      endpoint: 'technology',
      url: params.url,
      normalizedUrl: params.url,
      status,
      createdAt: new Date(0),
    };
    const order: string[] = [];
    const store = {
      createJobOnce: jest.fn(() => Promise.resolve(job)),
      markCompleted: jest.fn(() => {
        order.push('completed');
        return Promise.resolve();
      }),
    };
    const add = jest.fn(() => {
      order.push('queued');
      return Promise.resolve();
    });
    const queue = { add } as unknown as Queue<AnalyzeJobData>;
    const controller = new BaseAnalyzeController(
      {} as PrismaService,
      {} as UrlValidatorService,
      queue,
      queue,
      queue,
      queue,
      queue,
      queue,
      queue,
      queue,
      queue,
      queue,
      store as unknown as ConcordiumPaymentStore,
    );
    return { controller, store, add, order };
  }

  it('creates through the store, queues under the job id, then completes', async () => {
    const { controller, store, add, order } = paid();
    await expect(controller.createPaidJob(params)).resolves.toMatchObject({
      analyzeJobId: 'job1',
      status: 'queued',
    });
    expect(store.createJobOnce).toHaveBeenCalledWith(
      'tx1',
      expect.objectContaining({ paymentTxHash: 'tx1', payerAccount: 'payer' }),
    );
    expect(add).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ analyzeJobId: 'job1' }),
      { jobId: 'job1' },
    );
    expect(order).toEqual(['queued', 'completed']);
  });

  it('does not queue a job that has already been picked up', async () => {
    const { controller, add } = paid('completed');
    await controller.createPaidJob(params);
    expect(add).not.toHaveBeenCalled();
  });

  it('leaves the payment pending when queueing fails', async () => {
    const { controller, add, store } = paid();
    add.mockRejectedValue(new Error('redis down'));
    await expect(controller.createPaidJob(params)).rejects.toThrow(
      'redis down',
    );
    expect(store.markCompleted).not.toHaveBeenCalled();
  });

  it('stores the payer identity provider with the job', async () => {
    const { controller, store } = paid();
    await controller.createPaidJob({
      ...params,
      payerIdentityProvider: 'Test IP',
    });
    expect(store.createJobOnce).toHaveBeenCalledWith(
      'tx1',
      expect.objectContaining({ payerIdentityProvider: 'Test IP' }),
    );
  });

  it.each([
    ['on', true],
    ['off', false],
  ])(
    'shows the payer identity in the result only with the flag %s',
    async (_label, enabled) => {
      const job = {
        status: 'completed',
        result: { technologies: [] },
        paymentNetwork: 'ccd:test',
        payerIdentityProvider: 'Test IP',
      };
      const queue = {} as Queue<AnalyzeJobData>;
      const controller = new BaseAnalyzeController(
        {
          analyzeJob: { findUnique: () => Promise.resolve(job) },
        } as unknown as PrismaService,
        {} as UrlValidatorService,
        queue,
        queue,
        queue,
        queue,
        queue,
        queue,
        queue,
        queue,
        queue,
        queue,
        enabled ? ({} as ConcordiumPaymentStore) : undefined,
      );
      const outcome = await controller.getResult('job1');
      expect(outcome).toMatchObject({ ready: true });
      const { result } = outcome as { result: Record<string, unknown> };
      expect('payerIdentity' in result).toBe(enabled);
    },
  );

  it('routes a paid Concordium request through the same method', async () => {
    const { controller, store } = paid();
    const req = {} as FastifyRequest;
    setValidatedNormalizedUrl(req, params.url);
    setPaymentRecord(req, {
      paymentNetwork: 'ccd:test',
      payerAccount: 'payer',
      paymentTxHash: 'tx1',
    });
    await controller.createJob({
      url: params.url,
      endpoint: 'technology',
      req,
    });
    expect(store.createJobOnce).toHaveBeenCalledTimes(1);
  });
});
