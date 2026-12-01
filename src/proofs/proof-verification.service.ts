import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AnchorStatus } from '@prisma/client';
import { buildReport } from '../analyze/report';
import { PrismaService } from '../common/prisma/prisma.service';
import { ConcordiumClientAdapter } from '../concordium/concordium-client.adapter';
import type { ChainTransaction } from '../concordium/concordium.types';
import { AppConfigService } from '../config';
import { AgentStatusService } from './agent-status.service';
import {
  ANCHOR_PREFIX,
  anchorPayload,
  ReportHashService,
} from './report-hash.service';
import { ReportsService, type ProofBlock } from './reports.service';

export interface Verdict {
  valid: boolean;
  /** Why it is not valid. Empty when it is. */
  reasons: string[];
  reportHash: string | null;
  anchorTxHash: string | null;
  explorerUrl: string | null;
  agent: ProofBlock['agent'];
}

const TX_HASH = /^[0-9a-fA-F]{64}$/;

/**
 * Valid means all of: the anchor transaction is final, registers exactly
 * `sitelenz:v1:<hash of this report>`, was sent by Account A, and the SiteLenz
 * agent is Active and owned by A.
 */
@Injectable()
export class ProofVerificationService {
  private readonly logger = new Logger(ProofVerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly appConfig: AppConfigService,
    private readonly chain: ConcordiumClientAdapter,
    private readonly hashes: ReportHashService,
    private readonly agents: AgentStatusService,
    private readonly reports: ReportsService,
  ) {}

  /** The report as stored, against the anchor recorded with the job. */
  async verifyStored(analyzeJobId: string): Promise<Verdict> {
    const job = await this.prisma.analyzeJob.findUnique({
      where: { id: analyzeJobId },
    });
    if (!job) {
      throw new NotFoundException(`Analyze job "${analyzeJobId}" not found`);
    }
    if (!job.anchorStatus || !job.result) {
      return this.verdict(['not_anchored'], null, null);
    }
    if (job.anchorStatus !== AnchorStatus.anchored || !job.anchorTxHash) {
      return this.verdict(
        [
          job.anchorStatus === AnchorStatus.failed
            ? 'anchor_failed'
            : 'anchor_pending',
        ],
        job.reportHash,
        job.anchorTxHash,
      );
    }
    return this.check(buildReport(job), job.anchorTxHash);
  }

  /**
   * A report someone holds, against the anchor its proof block names. Nothing
   * stored is consulted.
   */
  async verifySubmitted(body: unknown): Promise<Verdict> {
    if (!isObject(body)) {
      return this.verdict(['not_a_report'], null, null);
    }
    const anchorTxHash = isObject(body.proof) ? body.proof.anchorTxHash : null;
    if (typeof anchorTxHash !== 'string' || !TX_HASH.test(anchorTxHash)) {
      return this.verdict(['no_anchor_transaction_in_proof'], null, null);
    }
    return this.check(body, anchorTxHash.toLowerCase());
  }

  private async check(
    report: Record<string, unknown>,
    anchorTxHash: string,
  ): Promise<Verdict> {
    let reportHash: string;
    try {
      reportHash = await this.hashes.hash(report);
    } catch {
      return this.verdict(['report_cannot_be_hashed'], null, anchorTxHash);
    }

    let tx: ChainTransaction | undefined;
    try {
      tx = await this.chain.getTransaction(anchorTxHash);
    } catch (err) {
      this.logger.warn(
        `Cannot read ${anchorTxHash}: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      return this.verdict(['node_unavailable'], reportHash, anchorTxHash);
    }

    const reasons = this.transactionProblems(tx, reportHash);
    reasons.push(...(await this.agents.problems()));
    return this.verdict(reasons, reportHash, anchorTxHash);
  }

  private transactionProblems(
    tx: ChainTransaction | undefined,
    reportHash: string,
  ): string[] {
    if (!tx) return ['anchor_transaction_not_found'];
    if (tx.status !== 'finalized') return ['anchor_not_final'];
    if (
      tx.transactionType !== 'registerData' ||
      tx.registeredDataHex === undefined
    ) {
      return ['not_a_data_registration'];
    }
    const problems: string[] = [];
    // The node returns the raw bytes, with no length prefix [C82].
    const registered = Buffer.from(tx.registeredDataHex, 'hex').toString(
      'utf8',
    );
    if (registered !== anchorPayload(reportHash)) {
      problems.push(
        registered.startsWith(ANCHOR_PREFIX)
          ? 'report_hash_mismatch'
          : 'not_a_sitelenz_anchor',
      );
    }
    if (tx.sender !== this.appConfig.concordium.sitelenzAccount) {
      problems.push('wrong_sender');
    }
    return problems;
  }

  private verdict(
    reasons: string[],
    reportHash: string | null,
    anchorTxHash: string | null,
  ): Verdict {
    return {
      valid: reasons.length === 0,
      reasons,
      reportHash,
      anchorTxHash,
      explorerUrl: this.reports.explorerUrl(anchorTxHash),
      agent: this.reports.agent(),
    };
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
