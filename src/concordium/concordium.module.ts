import { Module } from '@nestjs/common';
import { ConcordiumClientAdapter } from './concordium-client.adapter';
import { ConcordiumHealthService } from './concordium-health.service';
import { FacilitatorAdapter } from './facilitator.adapter';
import { RegistryService } from './registry.service';

/**
 * Concordium integration (hackathon, testnet). It is imported ONLY when
 * `CONCORDIUM_ENABLED=true` (AppModule, X402Module and HealthModule check
 * `isConcordiumEnabled`), so with the flag off none of these providers exist and
 * the app is unchanged.
 */
@Module({
  providers: [
    ConcordiumClientAdapter,
    FacilitatorAdapter,
    RegistryService,
    ConcordiumHealthService,
  ],
  exports: [
    ConcordiumClientAdapter,
    FacilitatorAdapter,
    RegistryService,
    ConcordiumHealthService,
  ],
})
export class ConcordiumModule {}
