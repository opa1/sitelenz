import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { ConcordiumPayment } from '@prisma/client';
import { BaseAnalyzeController } from '../analyze/base-analyze.controller';
import { ConcordiumClientAdapter } from '../concordium/concordium-client.adapter';
import { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import type { ChainTransaction } from '../concordium/concordium.types';

export const RECONCILE_INTERVAL_MS = 30_000;
/** Slack for node lag and clock skew before an unknown hash is given up. */
export const EXPIRY_GRACE_MS = 120_000;
const BATCH = 50;

/**
 * Settles the fate of every payment still pending: looks its transaction up by
 * hash and, once finalized, creates the job (exactly once) or marks the payment
 * failed. Runs at startup and every 30 s. Assumes one API instance for the
 * schedule; job creation is safe with any number.
 */
@Injectable()
export class ConcordiumReconcilerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ConcordiumReconcilerService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly store: ConcordiumPaymentStore,
    private readonly chain: ConcordiumClientAdapter,
    private readonly jobs: BaseAnalyzeController,
  ) {}

  onModuleInit(): void {
    // Not awaited: a slow node must not delay the boot.
    void this.reconcile();
    this.timer = setInterval(
      () => void this.reconcile(),
      RECONCILE_INTERVAL_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** One pass over the pending payments. Never throws. */
  async reconcile(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const payment of await this.store.pending(BATCH)) {
        try {
          await this.reconcileOne(payment);
        } catch (err) {
          this.logger.warn(
            `Could not reconcile ${payment.txHash}: ${messageOf(err)}`,
          );
          await this.store.touch(payment.txHash);
        }
      }
    } catch (err) {
      this.logger.warn(`Reconcile pass failed: ${messageOf(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async reconcileOne(payment: ConcordiumPayment): Promise<void> {
    // A job already exists: only queueing it was left unfinished.
    if (payment.analyzeJobId) return this.createJob(payment);

    const tx = await this.chain.getTransaction(payment.txHash);
    if (!tx) {
      if (Date.now() > payment.expiresAt.getTime() + EXPIRY_GRACE_MS) {
        return this.fail(payment, 'expired_without_inclusion');
      }
      return this.store.touch(payment.txHash);
    }
    if (tx.status !== 'finalized') return this.store.touch(payment.txHash);

    const offer = payment.offer as {
      asset?: string;
      amount?: string;
      payTo?: string;
    };
    if (offer.asset !== 'CCD') {
      // Token transfers are not decoded here; never guess either outcome.
      this.logger.error(
        `Cannot reconcile asset ${offer.asset} (tx ${payment.txHash}); check it by hand`,
      );
      return this.store.touch(payment.txHash);
    }
    const mismatch = mismatchOf(tx, payment.payer, offer);
    if (mismatch) return this.fail(payment, mismatch);
    return this.createJob(payment);
  }

  private async createJob(payment: ConcordiumPayment): Promise<void> {
    const job = await this.jobs.createPaidJob({
      txHash: payment.txHash,
      network: payment.network,
      payer: payment.payer,
      payerIdentityProvider: payment.payerIdentityProvider,
      endpoint: payment.endpoint,
      url: payment.url,
      webhookUrl: payment.webhookUrl,
    });
    this.logger.log(
      `Reconciled payment ${payment.txHash}: job ${job.analyzeJobId}`,
    );
  }

  private async fail(
    payment: ConcordiumPayment,
    reason: string,
  ): Promise<void> {
    await this.store.markFailed(payment.txHash, reason);
    this.logger.warn(`Payment ${payment.txHash} failed: ${reason}`);
  }
}

/** Why a finalized transaction is not the payment that was offered. */
function mismatchOf(
  tx: ChainTransaction,
  payer: string,
  offer: { amount?: string; payTo?: string },
): string | undefined {
  if (
    tx.transactionType !== 'transfer' &&
    tx.transactionType !== 'transferWithMemo'
  ) {
    return 'transaction_failed_on_chain';
  }
  if (tx.sender !== payer) return 'sender_mismatch';
  if (tx.transfer?.to !== offer.payTo) return 'recipient_mismatch';
  if (tx.transfer?.amountMicroCcd !== offer.amount) return 'amount_mismatch';
  return undefined;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'unknown error';
}
