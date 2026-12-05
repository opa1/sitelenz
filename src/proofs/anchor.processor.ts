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
 * A claim on a hash (a row carrying it with no transaction yet) older than this
 * belongs to a worker that died mid-send. Far above any realistic send.
 */
export const ANCHOR_CLAIM_STALE_MS = 10 * 60_000;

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
   * Shares another job's anchor for the same content, or sends one.
   *
   * The chain send is never inside a database transaction: a transaction has a
   * timeout, and one that closed under a send that then landed would be sent
   * again. Instead, under a short lock on the hash, the job either links to an
   * existing anchor or claims the hash (its row carries the hash with no
   * transaction yet); another worker that finds a fresh claim waits and retries
   * rather than sending. A claim older than ANCHOR_CLAIM_STALE_MS is a worker
   * that died, and is ignored.
   */
  private async shareOrSend(
    job: Job<AnchorJobData>,
    analyzeJobId: string,
    reportHash: string,
    payload: string,
    dropped: string | null,
  ): Promise<{ txHash: string; anchoredAt: Date | null; final: boolean }> {
    // Chain reads happen here, outside the transaction below.
    const excluded: string[] = dropped ? [dropped] : [];
    for (let i = 0; i < 5; i++) {
      const candidate = await this.existingAnchor(
        this.prisma,
        analyzeJobId,
        reportHash,
        excluded,
      );
      if (!candidate?.anchorTxHash) break;
      if (!(await this.isRejected(candidate.anchorTxHash))) break;
      // Rejected on chain: it will never prove anything, so it is not shared.
      excluded.push(candidate.anchorTxHash);
    }

    const decision = await this.prisma.$transaction(
      async (db) => {
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${reportHash}))`;
        const shared = await this.existingAnchor(
          db,
          analyzeJobId,
          reportHash,
          excluded,
        );
        if (shared?.anchorTxHash) {
          await db.analyzeJob.update({
            where: { id: analyzeJobId },
            data: {
              reportHash,
              anchorTxHash: shared.anchorTxHash,
              anchorStatus: shared.anchorStatus,
              anchoredAt: shared.anchoredAt,
            },
          });
          return { kind: 'shared' as const, shared };
        }
        const sending = await db.analyzeJob.findFirst({
          where: {
            id: { not: analyzeJobId },
            reportHash,
            anchorTxHash: null,
            anchorStatus: AnchorStatus.pending,
            updatedAt: { gt: new Date(Date.now() - ANCHOR_CLAIM_STALE_MS) },
          },
          select: { id: true },
        });
        if (sending) return { kind: 'busy' as const, by: sending.id };
        // Claim the hash: the row now carries it, with no transaction yet.
        await db.analyzeJob.update({
          where: { id: analyzeJobId },
          data: { reportHash, anchorStatus: AnchorStatus.pending },
        });
        return { kind: 'claimed' as const };
      },
      { timeout: 15_000, maxWait: 15_000 },
    );

    if (decision.kind === 'busy') {
      // BullMQ retries with a delay; by then the other worker has a transaction.
      throw new Error(
        `Job ${decision.by} is sending the anchor for this report; trying again later`,
      );
    }
    if (decision.kind === 'shared') {
      const { shared } = decision;
      // The wait for a shared transaction starts now, not at the epoch.
      await job.updateData({ analyzeJobId, submittedAt: Date.now() });
      this.logger.log(
        `Job ${analyzeJobId} shares the anchor ${shared.anchorTxHash} of job ${shared.id}`,
      );
      return {
        txHash: shared.anchorTxHash as string,
        anchoredAt: shared.anchoredAt,
        final: shared.anchorStatus === AnchorStatus.anchored,
      };
    }

    let txHash: string;
    try {
      ({ txHash } = await this.chain.submitRegisterData(payload));
    } catch (err) {
      // Nothing was sent: release the claim so another worker need not wait.
      await this.prisma.analyzeJob
        .update({ where: { id: analyzeJobId }, data: { reportHash: null } })
        .catch(() => undefined);
      throw err;
    }
    await job.updateData({ analyzeJobId, submittedAt: Date.now() });
    await this.prisma.analyzeJob.update({
      where: { id: analyzeJobId },
      data: {
        reportHash,
        anchorTxHash: txHash,
        anchorStatus: AnchorStatus.pending,
      },
    });
    return { txHash, anchoredAt: null, final: false };
  }

  /** Another job whose anchor holds exactly this hash, the oldest first. */
  private existingAnchor(
    db: Pick<Prisma.TransactionClient, 'analyzeJob'>,
    analyzeJobId: string,
    reportHash: string,
    excluded: string[],
  ) {
    return db.analyzeJob.findFirst({
      where: {
        id: { not: analyzeJobId },
        reportHash,
        // Never a transaction this job has given up on, or one rejected on chain.
        anchorTxHash: { not: null, notIn: excluded },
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
