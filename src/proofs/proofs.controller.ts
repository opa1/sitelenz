import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { ProofVerificationService } from './proof-verification.service';

const HASHING_RULE =
  'Hashing rule: SHA-256 (lowercase hex) over the RFC 8785 canonical JSON of exactly the object `GET /v1/analyze/{endpoint}/{id}/result` answers, without its `proof` block. On chain: a RegisterData transaction from the SiteLenz account holding `sitelenz:v1:<hash>` (Concordium testnet).';
const VALID_MEANS =
  '`valid` is true only if the anchor transaction is final, registers exactly this report hash, was sent by the SiteLenz account, and the SiteLenz agent is Active and owned by that account.';

const VERDICT_SCHEMA = {
  type: 'object' as const,
  properties: {
    status: {
      type: 'string' as const,
      enum: ['valid', 'invalid', 'pending', 'not_anchored', 'unavailable'],
      description:
        'pending: the report matches but its anchor is not final yet; ask again after retryAfterSeconds.',
    },
    valid: {
      type: 'boolean' as const,
      nullable: true,
      description:
        'true proven, false disproven or never anchored, null not decided yet',
    },
    retryAfterSeconds: { type: 'number' as const },
    blockHash: { type: 'string' as const, nullable: true },
    reasons: { type: 'array' as const, items: { type: 'string' as const } },
    reportHash: { type: 'string' as const, nullable: true },
    anchorTxHash: { type: 'string' as const, nullable: true },
    explorerUrl: { type: 'string' as const, nullable: true },
    agent: {
      type: 'object' as const,
      properties: {
        tokenId: { type: 'string' as const, nullable: true },
        registry: { type: 'string' as const },
        network: { type: 'string' as const },
      },
    },
  },
};

// Free: no payment guard, only the 'global' throttle tier.
@SkipThrottle({ 'analysis-create': true })
@ApiTags('proofs')
@Controller('v1/proofs')
export class ProofsController {
  constructor(private readonly verification: ProofVerificationService) {}

  @Get(':analyzeJobId')
  @ApiOperation({
    summary: 'Verify the stored report of a job against its on-chain anchor',
    description: `${VALID_MEANS} ${HASHING_RULE}`,
  })
  @ApiParam({
    name: 'analyzeJobId',
    example: 'sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2',
  })
  @ApiResponse({ status: 200, schema: VERDICT_SCHEMA })
  @ApiResponse({ status: 404, description: 'No analyze job with this id' })
  verifyStored(@Param('analyzeJobId') analyzeJobId: string) {
    return this.verification.verifyStored(analyzeJobId);
  }

  @Post('verify')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Verify a report you hold against the anchor its proof names',
    description: `Send the report exactly as the result route returned it, including its \`proof\` block. ${VALID_MEANS} A valid answer shows that SiteLenz anchored exactly this content; it does not name a job. ${HASHING_RULE}`,
  })
  @ApiBody({
    schema: {
      type: 'object',
      example: {
        technologies: [],
        proof: { anchorTxHash: '0'.repeat(64) },
      },
    },
  })
  @ApiResponse({ status: 200, schema: VERDICT_SCHEMA })
  // `unknown` keeps the validation pipe from stripping fields of the report.
  verifySubmitted(@Body() report: unknown) {
    return this.verification.verifySubmitted(report);
  }
}
