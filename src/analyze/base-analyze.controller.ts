import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AnalyzeJobStatus } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import { PrismaService } from '../common/prisma/prisma.service';
import { UrlValidatorService } from '../common/utils/url-validator.service';
import { InvalidUrlException } from '../common/exceptions/invalid-url.exception';
import { AnalysisNotFailedException } from '../common/exceptions/analysis-not-failed.exception';
import { generateAnalyzeJobId } from '../common/utils/id';
import { getValidatedNormalizedUrl } from '../x402/validated-url';
import { getPaymentRecord } from '../x402/payment-record';
import { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import { buildReport } from './report';
import { ReportsService } from '../proofs/reports.service';
import {
  ANALYZE_AI_SUMMARY_JOB_NAME,
  ANALYZE_AI_SUMMARY_QUEUE,
  ANALYZE_BUSINESS_JOB_NAME,
  ANALYZE_BUSINESS_QUEUE,
  ANALYZE_FULL_JOB_NAME,
  ANALYZE_FULL_QUEUE,
  ANALYZE_PERFORMANCE_JOB_NAME,
  ANALYZE_PERFORMANCE_QUEUE,
  ANALYZE_SCREENSHOTS_JOB_NAME,
  ANALYZE_SCREENSHOTS_QUEUE,
  ANALYZE_SECURITY_JOB_NAME,
  ANALYZE_SECURITY_QUEUE,
  ANALYZE_SEO_JOB_NAME,
  ANALYZE_SEO_QUEUE,
  ANALYZE_STANDARD_JOB_NAME,
  ANALYZE_STANDARD_QUEUE,
  ANALYZE_TECHNOLOGY_JOB_NAME,
  ANALYZE_TECHNOLOGY_QUEUE,
  ANALYZE_UX_ACCESSIBILITY_JOB_NAME,
  ANALYZE_UX_ACCESSIBILITY_QUEUE,
} from '../queue/queue.constants';
import type { AnalyzeEndpoint, AnalyzeJobData } from './analyze-job.interface';
import { AnalyzeJobCreatedResponseDto } from './dto/analyze-job-created-response.dto';
import { AnalyzeJobStatusResponseDto } from './dto/analyze-job-status-response.dto';
import { AnalyzeResultPendingResponseDto } from './dto/analyze-result-pending-response.dto';
import { RetryAnalyzeJobResponseDto } from './dto/retry-analyze-job-response.dto';

export interface CreateAnalyzeJobParams {
  url: string;
  webhookUrl?: string;
  endpoint: AnalyzeEndpoint;
  req: FastifyRequest;
}

/** A job that a settled Concordium transaction paid for. */
export interface PaidJobParams {
  txHash: string;
  network: string;
  payer: string | null;
  endpoint: string;
  url: string;
  webhookUrl: string | null;
  payerIdentityProvider?: string | null;
}

export type AnalyzeResultOutcome =
  | { ready: true; result: Record<string, unknown> }
  | { ready: false; pending: AnalyzeResultPendingResponseDto };

const JOB_NAME_BY_ENDPOINT: Record<AnalyzeEndpoint, string> = {
  technology: ANALYZE_TECHNOLOGY_JOB_NAME,
  seo: ANALYZE_SEO_JOB_NAME,
  security: ANALYZE_SECURITY_JOB_NAME,
  business: ANALYZE_BUSINESS_JOB_NAME,
  performance: ANALYZE_PERFORMANCE_JOB_NAME,
  'ux-accessibility': ANALYZE_UX_ACCESSIBILITY_JOB_NAME,
  screenshots: ANALYZE_SCREENSHOTS_JOB_NAME,
  'ai-summary': ANALYZE_AI_SUMMARY_JOB_NAME,
  standard: ANALYZE_STANDARD_JOB_NAME,
  full: ANALYZE_FULL_JOB_NAME,
};

function newJobData(
  endpoint: string,
  normalizedUrl: string,
  webhookUrl: string | null,
) {
  return {
    id: generateAnalyzeJobId(),
    endpoint,
    url: normalizedUrl,
    normalizedUrl,
    status: AnalyzeJobStatus.queued,
    progressStage: 'queued',
    webhookUrl,
  };
}

function createdResponse(job: {
  id: string;
  status: AnalyzeJobStatus;
  endpoint: string;
  createdAt: Date;
}): AnalyzeJobCreatedResponseDto {
  return {
    analyzeJobId: job.id,
    status: job.status,
    endpoint: job.endpoint,
    createdAt: job.createdAt.toISOString(),
  };
}

/**
 * Shared helper each per-endpoint controller injects and delegates to - not
 * itself a `@Controller` / has no routes of its own. Centralizes the
 * AnalyzeJob CRUD + queueing logic common to every analyze endpoint.
 */
@Injectable()
export class BaseAnalyzeController {
  private readonly queues: Record<AnalyzeEndpoint, Queue<AnalyzeJobData>>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly urlValidator: UrlValidatorService,
    @InjectQueue(ANALYZE_TECHNOLOGY_QUEUE)
    technologyQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_SEO_QUEUE) seoQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_SECURITY_QUEUE)
    securityQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_BUSINESS_QUEUE)
    businessQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_PERFORMANCE_QUEUE)
    performanceQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_UX_ACCESSIBILITY_QUEUE)
    uxAccessibilityQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_SCREENSHOTS_QUEUE)
    screenshotsQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_AI_SUMMARY_QUEUE)
    aiSummaryQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_STANDARD_QUEUE)
    standardQueue: Queue<AnalyzeJobData>,
    @InjectQueue(ANALYZE_FULL_QUEUE) fullQueue: Queue<AnalyzeJobData>,
    // Provided only when CONCORDIUM_ENABLED=true.
    @Optional() private readonly concordiumPayments?: ConcordiumPaymentStore,
    @Optional() private readonly reports?: ReportsService,
  ) {
    this.queues = {
      technology: technologyQueue,
      seo: seoQueue,
      security: securityQueue,
      business: businessQueue,
      performance: performanceQueue,
      'ux-accessibility': uxAccessibilityQueue,
      screenshots: screenshotsQueue,
      'ai-summary': aiSummaryQueue,
      standard: standardQueue,
      full: fullQueue,
    };
  }

  async createJob(
    params: CreateAnalyzeJobParams,
  ): Promise<AnalyzeJobCreatedResponseDto> {
    // The URL was already validated (protocol + DNS + SSRF) by X402Guard before
    // payment settled, and its normalized form stashed on the request - reuse
    // it rather than re-resolving DNS here (a second resolution would also
    // reopen a charge-then-reject window on a DNS rebind). The fallback only
    // runs if this method is ever reached without the guard having validated.
    let normalizedUrl = getValidatedNormalizedUrl(params.req);
    if (!normalizedUrl) {
      const validation = await this.urlValidator.validate(params.url);
      if (!validation.valid) {
        throw new InvalidUrlException(validation.reason);
      }
      normalizedUrl = validation.normalizedUrl;
    }

    // Set by X402Guard only when Concordium is enabled.
    const payment = getPaymentRecord(params.req);
    if (
      this.concordiumPayments &&
      payment?.paymentTxHash &&
      payment.paymentNetwork.startsWith('ccd:')
    ) {
      return this.createPaidJob({
        txHash: payment.paymentTxHash,
        network: payment.paymentNetwork,
        payer: payment.payerAccount,
        payerIdentityProvider: payment.payerIdentityProvider,
        endpoint: params.endpoint,
        url: normalizedUrl,
        webhookUrl: params.webhookUrl ?? null,
      });
    }

    const job = await this.prisma.analyzeJob.create({
      data: {
        ...newJobData(
          params.endpoint,
          normalizedUrl,
          params.webhookUrl ?? null,
        ),
        ...payment,
      },
    });
    await this.enqueue(job);
    return createdResponse(job);
  }

  /**
   * Creates and queues the job for a Concordium payment, exactly once per
   * transaction hash. Shared by the paid request and the reconciler; calling it
   * again returns the same job.
   */
  async createPaidJob(
    params: PaidJobParams,
  ): Promise<AnalyzeJobCreatedResponseDto> {
    const payments = this.concordiumPayments;
    if (!payments) throw new Error('Concordium payments are not enabled');
    const job = await payments.createJobOnce(params.txHash, {
      ...newJobData(params.endpoint, params.url, params.webhookUrl),
      paymentNetwork: params.network,
      payerAccount: params.payer,
      paymentTxHash: params.txHash,
      ...(params.payerIdentityProvider
        ? { payerIdentityProvider: params.payerIdentityProvider }
        : {}),
    });
    // BullMQ ignores a jobId it already holds. A job past 'queued' has been
    // picked up, so it must not be added again.
    if (job.status === AnalyzeJobStatus.queued) await this.enqueue(job);
    await payments.markCompleted(params.txHash);
    return createdResponse(job);
  }

  private async enqueue(job: {
    id: string;
    endpoint: string;
    url: string;
    normalizedUrl: string;
  }): Promise<void> {
    const endpoint = job.endpoint as AnalyzeEndpoint;
    const data: AnalyzeJobData = {
      analyzeJobId: job.id,
      endpoint,
      url: job.url,
      normalizedUrl: job.normalizedUrl,
    };
    await this.queues[endpoint].add(JOB_NAME_BY_ENDPOINT[endpoint], data, {
      jobId: job.id,
    });
  }

  async getJob(id: string): Promise<AnalyzeJobStatusResponseDto> {
    const job = await this.prisma.analyzeJob.findUnique({ where: { id } });
    if (!job) {
      throw new NotFoundException(`Analyze job "${id}" not found`);
    }

    return {
      analyzeJobId: job.id,
      endpoint: job.endpoint,
      status: job.status,
      progressStage: job.progressStage,
      createdAt: job.createdAt.toISOString(),
      completedAt: job.completedAt ? job.completedAt.toISOString() : null,
      ...(job.status === AnalyzeJobStatus.failed && job.errorMessage
        ? { errorMessage: job.errorMessage }
        : {}),
    };
  }

  async getResult(id: string): Promise<AnalyzeResultOutcome> {
    const job = await this.prisma.analyzeJob.findUnique({ where: { id } });
    if (!job) {
      throw new NotFoundException(`Analyze job "${id}" not found`);
    }

    if (job.status !== AnalyzeJobStatus.completed) {
      return {
        ready: false,
        pending: {
          analyzeJobId: job.id,
          status: job.status,
          message: 'Analysis not yet complete',
        },
      };
    }

    // With the flag off the stored result goes out as it is. With it on, the
    // report may carry the payer identity and a proof block.
    if (this.reports) return { ready: true, result: this.reports.present(job) };
    return {
      ready: true,
      result: this.concordiumPayments
        ? buildReport(job)
        : (job.result as Record<string, unknown>),
    };
  }

  async retryJob(id: string): Promise<RetryAnalyzeJobResponseDto> {
    const job = await this.prisma.analyzeJob.findUnique({ where: { id } });
    if (!job) {
      throw new NotFoundException(`Analyze job "${id}" not found`);
    }
    if (job.status !== AnalyzeJobStatus.failed) {
      throw new AnalysisNotFailedException();
    }

    const endpoint = job.endpoint as AnalyzeEndpoint;
    const queue = this.queues[endpoint];

    const updated = await this.prisma.analyzeJob.update({
      where: { id },
      data: {
        status: AnalyzeJobStatus.queued,
        progressStage: 'queued',
        completedAt: null,
        errorMessage: null,
      },
    });

    // The original job (same jobId) is still sitting in Redis in its failed
    // state - BullMQ treats add() with an existing jobId as a duplicate and
    // silently no-ops rather than re-queuing it, so it must be removed first.
    await queue.remove(id);
    await queue.add(
      JOB_NAME_BY_ENDPOINT[endpoint],
      {
        analyzeJobId: updated.id,
        endpoint,
        url: updated.url,
        normalizedUrl: updated.normalizedUrl,
      },
      { jobId: id },
    );

    return {
      analyzeJobId: updated.id,
      status: updated.status,
      endpoint: updated.endpoint,
      retried: true,
    };
  }
}
