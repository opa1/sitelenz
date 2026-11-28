import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';

// Only the 'global' throttle tier applies; this route creates nothing.
@SkipThrottle({ 'analysis-create': true })
@ApiTags('payments')
@Controller('v1/payments/concordium')
export class ConcordiumPaymentsController {
  constructor(private readonly store: ConcordiumPaymentStore) {}

  @Get(':txHash')
  @ApiOperation({
    summary: 'Outcome of a Concordium payment, by transaction hash',
    description:
      'Use this when a paid request answered 202: settlement was submitted but not yet confirmed. Once it is final the analysis job is created and its id appears here.',
  })
  @ApiParam({ name: 'txHash', description: '64 hex characters' })
  @ApiResponse({ status: 200, description: 'pending, completed or failed' })
  @ApiResponse({ status: 404, description: 'No such payment' })
  async outcome(@Param('txHash') txHash: string) {
    const hash = txHash.toLowerCase();
    const payment = /^[0-9a-f]{64}$/.test(hash)
      ? await this.store.find(hash)
      : null;
    if (!payment) throw new NotFoundException('Payment not found');
    // Deliberately omits the payer, the analyzed URL and the webhook URL.
    return {
      txHash: payment.txHash,
      network: payment.network,
      endpoint: payment.endpoint,
      status: payment.status,
      analyzeJobId: payment.analyzeJobId,
      failureReason: payment.failureReason,
      createdAt: payment.createdAt.toISOString(),
    };
  }
}
