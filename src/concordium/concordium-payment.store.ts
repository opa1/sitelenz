import { Injectable } from '@nestjs/common';
import type { PaymentRequirements } from '@x402/core/types';
import {
  ConcordiumPaymentStatus,
  Prisma,
  type AnalyzeJob,
  type ConcordiumPayment,
} from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';

export type NewConcordiumPayment = Pick<
  Prisma.ConcordiumPaymentCreateInput,
  | 'txHash'
  | 'network'
  | 'payer'
  | 'endpoint'
  | 'url'
  | 'webhookUrl'
  | 'expiresAt'
  | 'payerIdentityProvider'
> & { offer: PaymentRequirements; statusTokenHash: string };

/** Persistence of Concordium settlements, keyed by transaction hash. */
@Injectable()
export class ConcordiumPaymentStore {
  constructor(private readonly prisma: PrismaService) {}

  /** `exists` when this transaction was already recorded. */
  async record(data: NewConcordiumPayment): Promise<'created' | 'exists'> {
    const { count } = await this.prisma.concordiumPayment.createMany({
      data: [
        { ...data, offer: data.offer as unknown as Prisma.InputJsonValue },
      ],
      skipDuplicates: true,
    });
    return count === 1 ? 'created' : 'exists';
  }

  find(txHash: string): Promise<ConcordiumPayment | null> {
    return this.prisma.concordiumPayment.findUnique({ where: { txHash } });
  }

  /** Pending payments, least recently checked first. */
  pending(limit: number): Promise<ConcordiumPayment[]> {
    return this.prisma.concordiumPayment.findMany({
      where: { status: ConcordiumPaymentStatus.pending },
      orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } },
      take: limit,
    });
  }

  async touch(txHash: string): Promise<void> {
    await this.prisma.concordiumPayment.updateMany({
      where: { txHash },
      data: { lastCheckedAt: new Date() },
    });
  }

  /** Only a payment still pending and without a job can fail. */
  async markFailed(txHash: string, reason: string): Promise<void> {
    await this.prisma.concordiumPayment.updateMany({
      where: {
        txHash,
        status: ConcordiumPaymentStatus.pending,
        analyzeJobId: null,
      },
      data: {
        status: ConcordiumPaymentStatus.failed,
        failureReason: reason,
        lastCheckedAt: new Date(),
      },
    });
  }

  /** The job exists AND is queued. */
  async markCompleted(txHash: string): Promise<void> {
    await this.prisma.concordiumPayment.updateMany({
      where: { txHash, analyzeJobId: { not: null } },
      data: {
        status: ConcordiumPaymentStatus.completed,
        failureReason: null,
        lastCheckedAt: new Date(),
      },
    });
  }

  /**
   * Creates the job for a payment, at most once. The conditional update locks
   * the payment row, so of two concurrent callers one creates the job and the
   * other gets that same job back. Claim and insert commit together.
   */
  createJobOnce(
    txHash: string,
    job: Prisma.AnalyzeJobCreateInput,
  ): Promise<AnalyzeJob> {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.concordiumPayment.updateMany({
        where: { txHash, analyzeJobId: null },
        data: {
          analyzeJobId: job.id,
          status: ConcordiumPaymentStatus.pending,
          failureReason: null,
        },
      });
      if (claimed.count === 1) return tx.analyzeJob.create({ data: job });

      const payment = await tx.concordiumPayment.findUniqueOrThrow({
        where: { txHash },
      });
      return tx.analyzeJob.findUniqueOrThrow({
        where: { id: payment.analyzeJobId ?? '' },
      });
    });
  }
}
