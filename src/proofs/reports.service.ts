import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { AnchorStatus, type AnalyzeJob } from '@prisma/client';
import { Queue } from 'bullmq';
import { buildReport } from '../analyze/report';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppConfigService } from '../config';
import {
  REPORT_ANCHOR_JOB_NAME,
  REPORT_ANCHOR_QUEUE,
} from '../queue/queue.constants';

export const ANCHOR_ATTEMPTS = 8;
/** Doubles each time: the attempts span more than the transaction's expiry. */
export const ANCHOR_BACKOFF_MS = 30_000;
export const AGENT_REGISTRY = '<12802,0>';

export interface AnchorJobData {
  analyzeJobId: string;
  /** When the current transaction was submitted (ms). */
  submittedAt?: number;
}

export interface ProofBlock {
  reportHash: string | null;
  anchorStatus: AnchorStatus;
  anchorTxHash: string | null;
  /** When the anchor was final. A shared anchor keeps its first time. */
  anchoredAt: string | null;
  explorerUrl: string | null;
  agent: { tokenId: string | null; registry: string; network: string };
}

/**
 * The report side of a completed job: queueing its anchor and showing its
 * proof. Exists only when CONCORDIUM_ENABLED=true.
 */
@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly appConfig: AppConfigService,
    @InjectQueue(REPORT_ANCHOR_QUEUE)
    private readonly queue: Queue<AnchorJobData>,
  ) {}

  /**
   * Queues the anchor of a completed job. Returns at once and never throws:
   * anchoring never fails or delays an analysis.
   */
  requestAnchor(analyzeJobId: string): void {
    void this.enqueue(analyzeJobId).catch((err: unknown) => {
      this.logger.error(
        `Cannot queue the anchor of job ${analyzeJobId}: ${messageOf(err)}`,
      );
    });
  }

  /** Also how a failed anchor is queued again. */
  async enqueue(analyzeJobId: string): Promise<void> {
    await this.setStatus(analyzeJobId, AnchorStatus.pending);
    try {
      // A finished queue job under the same id would swallow the new one.
      await this.queue.remove(analyzeJobId);
      await this.queue.add(
        REPORT_ANCHOR_JOB_NAME,
        { analyzeJobId },
        {
          jobId: analyzeJobId,
          attempts: ANCHOR_ATTEMPTS,
          backoff: { type: 'exponential', delay: ANCHOR_BACKOFF_MS },
        },
      );
    } catch (err) {
      await this.setStatus(analyzeJobId, AnchorStatus.failed);
      throw err;
    }
  }

  /** The result as the result route answers it. */
  present(job: AnalyzeJob): Record<string, unknown> {
    const report = buildReport(job);
    const proof = this.proofBlock(job);
    return proof ? { ...report, proof } : report;
  }

  /** Absent for jobs that were never queued for anchoring. */
  proofBlock(job: AnalyzeJob): ProofBlock | undefined {
    if (!job.anchorStatus) return undefined;
    return {
      reportHash: job.reportHash,
      anchorStatus: job.anchorStatus,
      anchorTxHash: job.anchorTxHash,
      anchoredAt: job.anchoredAt ? job.anchoredAt.toISOString() : null,
      explorerUrl: this.explorerUrl(job.anchorTxHash),
      agent: this.agent(),
    };
  }

  explorerUrl(txHash: string | null): string | null {
    return txHash
      ? `${this.appConfig.concordium.explorerBase}/transaction/${txHash}`
      : null;
  }

  agent(): ProofBlock['agent'] {
    const { agentTokenId, registryNetwork } = this.appConfig.concordium;
    return {
      tokenId: agentTokenId || null,
      registry: AGENT_REGISTRY,
      network: registryNetwork,
    };
  }

  private async setStatus(id: string, status: AnchorStatus): Promise<void> {
    // Never takes an anchored report back.
    await this.prisma.analyzeJob.updateMany({
      where: {
        id,
        OR: [
          { anchorStatus: null },
          { anchorStatus: { not: AnchorStatus.anchored } },
        ],
      },
      data: { anchorStatus: status },
    });
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'unknown error';
}
