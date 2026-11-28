import {
  Controller,
  Get,
  Header,
  Headers,
  NotFoundException,
  Param,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import { statusTokenMatches } from '../concordium/status-token';

const STATUS_SCHEMA = {
  type: 'string' as const,
  enum: ['pending', 'completed', 'failed'],
};

// Only the 'global' throttle tier applies; these routes create nothing.
@SkipThrottle({ 'analysis-create': true })
@ApiTags('payments')
@Controller('v1/payments/concordium')
export class ConcordiumPaymentsController {
  constructor(private readonly store: ConcordiumPaymentStore) {}

  @Get(':txHash')
  @ApiOperation({
    summary: 'Status of a Concordium payment, by transaction hash',
    description:
      'Public: transaction hashes are visible on chain, so this answers with the status and nothing else. The job id needs the status token (see the /job route).',
  })
  @ApiParam({ name: 'txHash', description: '64 hex characters' })
  @ApiResponse({
    status: 200,
    description: 'pending, completed or failed',
    schema: {
      type: 'object',
      properties: { status: STATUS_SCHEMA },
      example: { status: 'pending' },
    },
  })
  @ApiResponse({ status: 404, description: 'No such payment' })
  async outcome(@Param('txHash') txHash: string) {
    const payment = await this.find(txHash);
    if (!payment) throw new NotFoundException('Payment not found');
    return { status: payment.status };
  }

  @Get(':txHash/job')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Job id of a Concordium payment, for the buyer',
    description:
      'Use this after a paid request answered 202 (payment submitted, not yet confirmed). That answer carries `statusToken`, shown only once; send it here as `X-Status-Token`. Once the payment is final, the job is created and `analyzeJobId` appears.',
  })
  @ApiParam({ name: 'txHash', description: '64 hex characters' })
  @ApiHeader({
    name: 'X-Status-Token',
    required: true,
    description: '`statusToken` from the 202 answer',
  })
  @ApiResponse({
    status: 200,
    description: 'Status, and the job id once the job exists',
    schema: {
      type: 'object',
      properties: {
        status: STATUS_SCHEMA,
        analyzeJobId: { type: 'string', nullable: true },
        failureReason: { type: 'string', nullable: true },
      },
      example: {
        status: 'completed',
        analyzeJobId: 'sl_aj_01J8Z9K3N8V5W6X7Y8Z9A0B1C2',
        failureReason: null,
      },
    },
  })
  @ApiResponse({
    status: 404,
    description:
      'No such payment, or the token is missing or wrong (not told apart)',
  })
  async job(
    @Param('txHash') txHash: string,
    @Headers('x-status-token') token?: string,
  ) {
    const payment = token ? await this.find(txHash) : null;
    if (!payment || !statusTokenMatches(token!, payment.statusTokenHash)) {
      throw new NotFoundException('Payment not found');
    }
    return {
      status: payment.status,
      analyzeJobId: payment.analyzeJobId,
      failureReason: payment.failureReason,
    };
  }

  private async find(txHash: string) {
    const hash = txHash.toLowerCase();
    return /^[0-9a-f]{64}$/.test(hash) ? this.store.find(hash) : null;
  }
}
