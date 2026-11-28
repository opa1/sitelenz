import { Module } from '@nestjs/common';
import { AnalyzeModule } from '../analyze/analyze.module';
import { ConcordiumModule } from '../concordium/concordium.module';
import { ConcordiumPaymentsController } from './concordium-payments.controller';
import { ConcordiumReconcilerService } from './concordium-reconciler.service';

/** Imported by AppModule only when `CONCORDIUM_ENABLED=true`. */
@Module({
  imports: [AnalyzeModule, ConcordiumModule],
  controllers: [ConcordiumPaymentsController],
  providers: [ConcordiumReconcilerService],
})
export class ConcordiumPaymentsModule {}
