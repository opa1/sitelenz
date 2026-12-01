import { Module } from '@nestjs/common';
import { isConcordiumEnabled } from '../config';
import { AgentCardV2Controller } from './agent-card-v2.controller';
import { DiscoveryController } from './discovery.controller';

@Module({
  controllers: [
    DiscoveryController,
    ...(isConcordiumEnabled() ? [AgentCardV2Controller] : []),
  ],
})
export class DiscoveryModule {}
