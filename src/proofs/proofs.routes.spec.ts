import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import type { AnalyzeJob } from '@prisma/client';
import type { Job } from 'bullmq';
import { createValidationPipe } from '../common/pipes/validation-pipe';
import { PrismaService } from '../common/prisma/prisma.service';
import { CrawlCacheService } from '../analyze/crawl-cache.service';
import { LightweightFetchService } from '../analyze/lightweight-fetch.service';
import { BaseAnalyzeProcessor } from '../analyze/base-analyze.processor';
import { ProofVerificationService } from './proof-verification.service';
import { ProofsController } from './proofs.controller';
import { ReportsService } from './reports.service';

jest.mock('../concordium/concordium-client.adapter', () => ({
  ConcordiumClientAdapter: class ConcordiumClientAdapter {},
}));

describe('proof routes', () => {
  let app: NestFastifyApplication;
  const verification = {
    verifyStored: jest.fn(() => Promise.resolve({ valid: true })),
    verifySubmitted: jest.fn(() => Promise.resolve({ valid: false })),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProofsController],
      providers: [
        { provide: ProofVerificationService, useValue: verification },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    // The same pipe main.ts installs globally.
    app.useGlobalPipes(createValidationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  afterAll(() => app.close());

  it('GET /v1/proofs/:id answers the verdict', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/proofs/job1' });
    expect(res.statusCode).toBe(200);
    expect(verification.verifyStored).toHaveBeenCalledWith('job1');
  });

  it('POST /v1/proofs/verify passes the report through unchanged, with 200', async () => {
    const report = {
      technologies: [{ name: 'x', nested: { a: 1, b: null } }],
      payerIdentity: { identityProvider: 'y' },
      proof: { anchorTxHash: 'z' },
    };
    const res = await app.inject({
      method: 'POST',
      url: '/v1/proofs/verify',
      payload: report,
    });
    expect(res.statusCode).toBe(200);
    expect(verification.verifySubmitted).toHaveBeenCalledWith(report);
  });
});

describe('completing a job', () => {
  @Injectable()
  class Processor extends BaseAnalyzeProcessor {
    // Declared, like every real processor, so Nest can read the parameters.
    constructor(
      prisma: PrismaService,
      crawlCache: CrawlCacheService,
      lightweightFetch: LightweightFetchService,
    ) {
      super(prisma, crawlCache, lightweightFetch);
    }
    process(_job: Job): Promise<void> {
      return Promise.resolve();
    }
    complete() {
      return this.completeJob('job1', { ok: true });
    }
  }

  /** A processor built by Nest itself, so the property injection is real. */
  async function injected(reports?: Partial<ReportsService>) {
    const update = jest.fn(() => Promise.resolve({} as AnalyzeJob));
    const moduleRef = await Test.createTestingModule({
      providers: [
        Processor,
        { provide: PrismaService, useValue: { analyzeJob: { update } } },
        { provide: CrawlCacheService, useValue: {} },
        { provide: LightweightFetchService, useValue: {} },
        ...(reports ? [{ provide: ReportsService, useValue: reports }] : []),
      ],
    }).compile();
    return { processor: moduleRef.get(Processor), update };
  }

  it('asks for the anchor after the completion is written', async () => {
    const requestAnchor = jest.fn();
    const { processor, update } = await injected({ requestAnchor });
    await processor.complete();

    expect(requestAnchor).toHaveBeenCalledWith('job1');
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(
      requestAnchor.mock.invocationCallOrder[0],
    );
  });

  it('asks for nothing when the completion write fails', async () => {
    const requestAnchor = jest.fn();
    const { processor, update } = await injected({ requestAnchor });
    update.mockRejectedValue(new Error('db down'));
    await expect(processor.complete()).rejects.toThrow('db down');
    expect(requestAnchor).not.toHaveBeenCalled();
  });

  it('completes without anchoring when Concordium is off', async () => {
    const { processor, update } = await injected();
    await processor.complete();
    expect(update).toHaveBeenCalledTimes(1);
  });
});
