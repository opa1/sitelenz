import { Controller, Get, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import { AppConfigService } from '../config';
import {
  AGENT_CARD_V2_FILE,
  loadRegisteredAgentCard,
} from './registered-agent-card';

/**
 * The version 2 Agent Card, at a URL of its own so the chain can move to it in
 * one transaction while the first URL keeps serving the first card. Registered
 * only while Concordium is enabled; otherwise the route does not exist.
 */
@ApiExcludeController()
@SkipThrottle({ 'analysis-create': true })
@Controller()
export class AgentCardV2Controller {
  private readonly card: Buffer;

  constructor(appConfig: AppConfigService) {
    this.card = loadRegisteredAgentCard(
      appConfig.publicBaseUrl,
      AGENT_CARD_V2_FILE,
    );
  }

  /** The committed bytes, never parsed or re-serialized. */
  @Get('.well-known/agent-card.v2.json')
  agentCardV2(@Res({ passthrough: true }) reply: FastifyReply) {
    reply
      .header('Content-Type', 'application/json')
      .header('Cache-Control', 'no-transform');
    return this.card;
  }
}
