import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { AnalyzeJobStatus, AnchorStatus } from '@prisma/client';
import type { Job } from 'bullmq';
import { buildReport } from '../analyze/report';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  ConcordiumClientAdapter,
  REGISTER_DATA_MAX_BYTES,
} from '../concordium/concordium-client.adapter';
import {
  REPORT_ANCHOR_QUEUE,
  WORKER_POLL_TUNING,
} from '../queue/queue.constants';
import { anchorPayload, ReportHashService } from './report-hash.service';
import type { AnchorJobData } from './reports.service';

export const ANCHOR_FINALIZATION_TIMEOUT_MS = 60_000;
/**
 * A submitted transaction the node does not know is given up, and sent again,
 * only after it can no longer be included: its 10 minute expiry plus slack.
 */
export const ANCHOR_RESUBMIT_AFTER_MS = 12 * 60_000;

/**
 * Registers a report's hash on chain, signed by Account A. One at a time: the
 * transactions share A's nonce. It only ever writes the anchor columns, so it
 * cannot fail the analysis.
 */
@Processor(REPORT_ANCHOR_QUEUE, {
  concurrency: 1,
  // Above the finalization wait; renewed while a job runs.
  lockDuration: 180_000,
  lockRenewTime: 30_000,
  ...WORKER_POLL_TUNING,
})
export class ReportAnchorProcessor extends WorkerHost {
  private readonly logger = new Logger(ReportAnchorProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly chain: ConcordiumClientAdapter,
    private readonly hashes: ReportHashService,
  ) {
    super();
  }

  async process(job: Job<AnchorJobData>): Promise<void> {
    const { analyzeJobId } = job.data;
    const row = await this.prisma.analyzeJob.findUnique({
      where: { id: analyzeJobId },
    });
    if (!row || row.status !== AnalyzeJobStatus.completed || !row.result) {
      this.logger.warn(`Nothing to anchor for job ${analyzeJobId}`);
      return;
    }
    if (row.anchorStatus === AnchorStatus.anchored) return;

    const reportHash = await this.hashes.hash(buildReport(row));
    const payload = anchorPayload(reportHash);
    const bytes = Buffer.byteLength(payload, 'utf8');
    if (bytes >= REGISTER_DATA_MAX_BYTES) {
      throw new Error(`Anchor payload is ${bytes} bytes`);
    }

    // A transaction sent by an earlier attempt is waited for, not repeated.
    let txHash = row.reportHash === reportHash ? row.anchorTxHash : null;
    let anchoredAt: Date | null = row.anchoredAt;
    if (txHash && (await this.isDead(txHash, job.data.submittedAt))) {
      txHash = null;
    }
    // The same content may already have an anchor, pending or final (a cached
    // result gives the same report again). Share it instead of paying again;
    // the first anchor's time stays the proof's time.
    if (!txHash) {
      const shared = await this.existingAnchor(analyzeJobId, reportHash);
      if (shared?.anchorTxHash) {
        txHash = shared.anchorTxHash;
        anchoredAt = shared.anchoredAt;
        await this.prisma.analyzeJob.update({
          where: { id: analyzeJobId },
          data: {
            reportHash,
            anchorTxHash: txHash,
            anchorStatus: shared.anchorStatus,
            anchoredAt: shared.anchoredAt,
          },
        });
        this.logger.log(
          `Job ${analyzeJobId} shares the anchor ${txHash} of job ${shared.id}`,
        );
        if (shared.anchorStatus === AnchorStatus.anchored) return;
      }
    }
    if (!txHash) {
      ({ txHash } = await this.chain.submitRegisterData(payload));
      await job.updateData({ analyzeJobId, submittedAt: Date.now() });
      await this.prisma.analyzeJob.update({
        where: { id: analyzeJobId },
        data: {
          reportHash,
          anchorTxHash: txHash,
          anchorStatus: AnchorStatus.pending,
        },
      });
    }

    await this.chain.waitForFinalization(
      txHash,
      ANCHOR_FINALIZATION_TIMEOUT_MS,
    );
    const tx = await this.chain.getTransaction(txHash);
    if (tx?.status !== 'finalized' || tx.transactionType !== 'registerData') {
      throw new Error(`Anchor transaction ${txHash} did not register the data`);
    }
    await this.prisma.analyzeJob.update({
      where: { id: analyzeJobId },
      data: {
        anchorStatus: AnchorStatus.anchored,
        anchoredAt: anchoredAt ?? new Date(),
      },
    });
    this.logger.log(`Anchored job ${analyzeJobId}: tx ${txHash}`);
  }

  /** After the last attempt the anchor is marked failed. */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<AnchorJobData> | undefined, err: Error) {
    if (!job) return;
    const { analyzeJobId } = job.data;
    this.logger.warn(
      `Anchor attempt ${job.attemptsMade} failed for job ${analyzeJobId}: ${err.message}`,
    );
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
    try {
      await this.prisma.analyzeJob.updateMany({
        where: { id: analyzeJobId, anchorStatus: AnchorStatus.pending },
        data: { anchorStatus: AnchorStatus.failed },
      });
    } catch (updateError) {
      this.logger.error(
        `Cannot mark the anchor of job ${analyzeJobId} failed: ${updateError instanceof Error ? updateError.message : 'unknown error'}`,
      );
    }
  }

  /** Another job whose anchor holds exactly this hash, the oldest first. */
  private existingAnchor(analyzeJobId: string, reportHash: string) {
    return this.prisma.analyzeJob.findFirst({
      where: {
        id: { not: analyzeJobId },
        reportHash,
        anchorTxHash: { not: null },
        anchorStatus: { in: [AnchorStatus.pending, AnchorStatus.anchored] },
      },
      orderBy: [{ anchoredAt: { sort: 'asc', nulls: 'last' } }],
      select: {
        id: true,
        anchorTxHash: true,
        anchorStatus: true,
        anchoredAt: true,
      },
    });
  }

  /** True when an earlier transaction can no longer anchor anything. */
  private async isDead(
    txHash: string,
    submittedAt: number | undefined,
  ): Promise<boolean> {
    const tx = await this.chain.getTransaction(txHash);
    if (tx) {
      // Finalized but not a registration: it was rejected on chain.
      return tx.status === 'finalized' && tx.transactionType !== 'registerData';
    }
    return Date.now() - (submittedAt ?? 0) > ANCHOR_RESUBMIT_AFTER_MS;
  }
}
