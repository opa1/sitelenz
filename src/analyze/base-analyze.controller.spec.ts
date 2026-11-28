import type { Queue } from 'bullmq';
import type { FastifyRequest } from 'fastify';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { UrlValidatorService } from '../common/utils/url-validator.service';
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
