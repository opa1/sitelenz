import { Module } from '@nestjs/common';
import { isConcordiumEnabled } from '../config';
import { ConcordiumModule } from '../concordium/concordium.module';
import { HealthController } from './health.controller';

@Module({
  imports: isConcordiumEnabled() ? [ConcordiumModule] : [],
  controllers: [HealthController],
})
export class HealthModule {}
