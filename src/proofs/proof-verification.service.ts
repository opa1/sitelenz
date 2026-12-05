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

/**
 * - `valid`: the anchor is final, registers exactly this report and the agent
 *   is fine.
 * - `invalid`: something is wrong with the report or its anchor. A report that
 *   differs from what was anchored is always `report_hash_mismatch`, whatever
 *   the state of the anchor.
 * - `pending`: the report matches but the anchor is not final yet. Ask again.
 * - `not_anchored`: no anchor exists (or its anchoring failed).
 * - `unavailable`: the node could not be asked. Ask again.
 */
export type VerdictStatus =
  'valid' | 'invalid' | 'pending' | 'not_anchored' | 'unavailable';

export interface Verdict {
  status: VerdictStatus;
  /** true: proven. false: disproven or never anchored. null: not decided yet. */
  valid: boolean | null;
  /** Why it is not valid. Empty when it is. */
  reasons: string[];
  reportHash: string | null;
  anchorTxHash: string | null;
  /** The block of a final anchor. */
  blockHash: string | null;
  explorerUrl: string | null;
  /** Only while `valid` is null. */
  retryAfterSeconds?: number;
  agent: ProofBlock['agent'];
}

export const RETRY_AFTER_SECONDS = 5;
const TX_HASH = /^[0-9a-fA-F]{64}$/;

/**
 * Valid means all of: the anchor transaction is final, registers exactly
 * `sitelenz:v1:<hash of this report>`, was sent by Account A, and the SiteLenz
 * agent is Active and owned by A. The report is compared first.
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
    if (!job.result) {
      return this.verdict('not_anchored', ['job_not_completed']);
    }
    const report = buildReport(job);
    let reportHash: string;
    try {
      reportHash = await this.hashes.hash(report);
    } catch {
      return this.verdict('invalid', ['report_cannot_be_hashed']);
    }
    // The stored result must still be what was hashed when it was anchored.
    if (job.reportHash && job.reportHash !== reportHash) {
      return this.verdict('invalid', ['report_hash_mismatch'], {
        reportHash,
        anchorTxHash: job.anchorTxHash,
      });
    }
    if (!job.anchorStatus) {
      return this.verdict('not_anchored', ['not_anchored'], { reportHash });
    }
    if (job.anchorStatus === AnchorStatus.failed) {
      // Its own anchoring gave up, but identical content may be anchored by
      // another job: the same hash on chain proves this report too.
      const other = await this.recordedAnchor(reportHash);
      return other
        ? this.check(reportHash, other)
        : this.verdict('not_anchored', ['anchor_failed'], { reportHash });
    }
    if (!job.anchorTxHash) {
      return this.verdict('pending', ['anchor_queued'], { reportHash });
    }
    return this.check(reportHash, job.anchorTxHash);
  }

  /**
   * A report someone holds. Its proof block may name the anchor transaction;
   * without one, an anchor SiteLenz recorded for exactly this content is used.
   */
  async verifySubmitted(body: unknown): Promise<Verdict> {
    if (!isObject(body)) return this.verdict('invalid', ['not_a_report']);
    const named = isObject(body.proof) ? body.proof.anchorTxHash : undefined;
    if (named !== undefined && named !== null) {
      if (typeof named !== 'string' || !TX_HASH.test(named)) {
        return this.verdict('invalid', ['no_anchor_transaction_in_proof']);
      }
    }
    let reportHash: string;
    try {
      reportHash = await this.hashes.hash(body);
    } catch {
      return this.verdict('invalid', ['report_cannot_be_hashed']);
    }
    const txHash =
      typeof named === 'string'
        ? named.toLowerCase()
        : await this.recordedAnchor(reportHash);
    if (!txHash) {
      return this.verdict('not_anchored', ['not_anchored'], { reportHash });
    }
    return this.check(reportHash, txHash);
  }

  /** Compares the hash with the anchor, in this order, and stops at the first answer. */
  private async check(reportHash: string, txHash: string): Promise<Verdict> {
    const known = await this.recordedHash(txHash);
    let tx: ChainTransaction | undefined;
    try {
      tx = await this.chain.getTransaction(txHash);
    } catch (err) {
      this.logger.warn(
        `Cannot read ${txHash}: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      // What SiteLenz sent can still be compared without the node.
      if (known && known !== reportHash) {
        return this.verdict('invalid', ['report_hash_mismatch'], {
          reportHash,
          anchorTxHash: txHash,
        });
      }
      return this.verdict('unavailable', ['node_unavailable'], {
        reportHash,
        anchorTxHash: txHash,
      });
    }
    const at = { reportHash, anchorTxHash: txHash };

    // 1. The content. Always decided first, whatever the anchor's state.
    if (tx?.registeredDataHex !== undefined) {
      // The node returns the raw bytes, with no length prefix [C82].
      const registered = Buffer.from(tx.registeredDataHex, 'hex').toString(
        'utf8',
      );
      if (registered !== anchorPayload(reportHash)) {
        return this.verdict(
          'invalid',
          [
            registered.startsWith(ANCHOR_PREFIX)
              ? 'report_hash_mismatch'
              : 'not_a_sitelenz_anchor',
          ],
          at,
        );
      }
    } else if (known && known !== reportHash) {
      // Not in a block yet: compare with what SiteLenz sent.
      return this.verdict('invalid', ['report_hash_mismatch'], at);
    }

    // 2. Is there a transaction to wait for?
    if (!tx) {
      return known
        ? this.verdict('pending', ['anchor_not_visible_yet'], at)
        : this.verdict('invalid', ['anchor_transaction_not_found'], at);
    }
    if (
      tx.transactionType !== undefined &&
      tx.transactionType !== 'registerData'
    ) {
      return this.verdict('invalid', ['not_a_data_registration'], at);
    }
    if (tx.sender !== undefined && tx.sender !== this.sitelenzAccount()) {
      return this.verdict('invalid', ['wrong_sender'], at);
    }

    // 3. It matches. Final?
    if (tx.status !== 'finalized') {
      return this.verdict('pending', ['anchor_not_final'], at);
    }

    // 4. The agent behind it.
    const problems = await this.agents.problems();
    return problems.length
      ? this.verdict('invalid', problems, { ...at, blockHash: tx.blockHash })
      : this.verdict('valid', [], { ...at, blockHash: tx.blockHash });
  }

  private sitelenzAccount(): string {
    return this.appConfig.concordium.sitelenzAccount;
  }

  /** The anchor SiteLenz recorded for this content: the oldest one. */
  private async recordedAnchor(reportHash: string): Promise<string | null> {
    const job = await this.prisma.analyzeJob.findFirst({
      where: {
        reportHash,
        anchorTxHash: { not: null },
        anchorStatus: { in: [AnchorStatus.pending, AnchorStatus.anchored] },
      },
      orderBy: [{ anchoredAt: { sort: 'asc', nulls: 'last' } }],
      select: { anchorTxHash: true },
    });
    return job?.anchorTxHash ?? null;
  }

  /** The hash SiteLenz sent in this transaction, if it sent it. */
  private async recordedHash(txHash: string): Promise<string | null> {
    const job = await this.prisma.analyzeJob.findFirst({
      where: { anchorTxHash: txHash, reportHash: { not: null } },
      select: { reportHash: true },
    });
    return job?.reportHash ?? null;
  }

  private verdict(
    status: VerdictStatus,
    reasons: string[],
    found: {
      reportHash?: string | null;
      anchorTxHash?: string | null;
      blockHash?: string | null;
    } = {},
  ): Verdict {
    const undecided = status === 'pending' || status === 'unavailable';
    const anchorTxHash = found.anchorTxHash ?? null;
    return {
      status,
      valid: status === 'valid' ? true : undecided ? null : false,
      reasons,
      reportHash: found.reportHash ?? null,
      anchorTxHash,
      blockHash: found.blockHash ?? null,
      explorerUrl: this.reports.explorerUrl(anchorTxHash),
      ...(undecided ? { retryAfterSeconds: RETRY_AFTER_SECONDS } : {}),
      agent: this.reports.agent(),
    };
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
