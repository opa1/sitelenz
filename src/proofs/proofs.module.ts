import { Module } from '@nestjs/common';
import { ConcordiumModule } from '../concordium/concordium.module';
import { AgentStatusService } from './agent-status.service';
import { ReportAnchorProcessor } from './anchor.processor';
import { Canonicalizer } from './canonicalizer';
import { ProofVerificationService } from './proof-verification.service';
import { ProofsController } from './proofs.controller';
import { ReportHashService } from './report-hash.service';
import { ReportsModule } from './reports.module';

/** Imported by AppModule only when `CONCORDIUM_ENABLED=true`. */
@Module({
  imports: [ConcordiumModule, ReportsModule],
  controllers: [ProofsController],
  providers: [
    Canonicalizer,
    ReportHashService,
    ReportAnchorProcessor,
    AgentStatusService,
    ProofVerificationService,
  ],
})
export class ProofsModule {}
