import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { AnalyzeJobStatus, AnchorStatus, Prisma } from '@prisma/client';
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
    let dropped: string | null = null;
    if (txHash && (await this.isDead(txHash, job.data.submittedAt))) {
      dropped = txHash;
      txHash = null;
    }
    if (!txHash) {
      const claim = await this.shareOrSend(
        job,
        analyzeJobId,
        reportHash,
        payload,
        dropped,
      );
      if (claim.final) return;
      txHash = claim.txHash;
      anchoredAt = claim.anchoredAt;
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

  /**
   * Shares another job's anchor for the same content, or sends one. Held under
   * a lock on the hash, in the database, so that two workers (two instances)
   * cannot both miss each other and send two transactions.
   */
  private shareOrSend(
    job: Job<AnchorJobData>,
    analyzeJobId: string,
    reportHash: string,
    payload: string,
    dropped: string | null,
  ): Promise<{ txHash: string; anchoredAt: Date | null; final: boolean }> {
    return this.prisma.$transaction(
      async (db) => {
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${reportHash}))`;
        const shared = await this.existingAnchor(
          db,
          analyzeJobId,
          reportHash,
          dropped,
        );
        // An anchor rejected on chain is not shared: it will never prove anything.
        if (
          shared?.anchorTxHash &&
          !(await this.isRejected(shared.anchorTxHash))
        ) {
          await db.analyzeJob.update({
            where: { id: analyzeJobId },
            data: {
              reportHash,
              anchorTxHash: shared.anchorTxHash,
              anchorStatus: shared.anchorStatus,
              anchoredAt: shared.anchoredAt,
            },
          });
          // The wait for a shared transaction starts now, not at the epoch.
          await job.updateData({ analyzeJobId, submittedAt: Date.now() });
          this.logger.log(
            `Job ${analyzeJobId} shares the anchor ${shared.anchorTxHash} of job ${shared.id}`,
          );
          return {
            txHash: shared.anchorTxHash,
            anchoredAt: shared.anchoredAt,
            final: shared.anchorStatus === AnchorStatus.anchored,
          };
        }
        const { txHash } = await this.chain.submitRegisterData(payload);
        await job.updateData({ analyzeJobId, submittedAt: Date.now() });
        await db.analyzeJob.update({
          where: { id: analyzeJobId },
          data: {
            reportHash,
            anchorTxHash: txHash,
            anchorStatus: AnchorStatus.pending,
          },
        });
        return { txHash, anchoredAt: null, final: false };
      },
      { timeout: 90_000, maxWait: 30_000 },
    );
  }

  /** Another job whose anchor holds exactly this hash, the oldest first. */
  private existingAnchor(
    db: Prisma.TransactionClient,
    analyzeJobId: string,
    reportHash: string,
    dropped: string | null,
  ) {
    return db.analyzeJob.findFirst({
      where: {
        id: { not: analyzeJobId },
        reportHash,
        // Never the transaction this job has just given up on.
        anchorTxHash: dropped ? { not: dropped } : { not: null },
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

  /** Final on chain, but not a data registration: it was rejected. */
  private async isRejected(txHash: string): Promise<boolean> {
    const tx = await this.chain.getTransaction(txHash);
    return tx?.status === 'finalized' && tx.transactionType !== 'registerData';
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
