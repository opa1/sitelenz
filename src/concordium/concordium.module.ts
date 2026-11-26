import { Module } from '@nestjs/common';
import { ConcordiumClientAdapter } from './concordium-client.adapter';
import { FacilitatorAdapter } from './facilitator.adapter';
import { RegistryService } from './registry.service';

/**
 * Concordium integration (hackathon, testnet). AppModule imports this ONLY when
 * `CONCORDIUM_ENABLED=true` (see `isConcordiumEnabled` in src/config), so with
 * the flag off none of these providers exist and the app is unchanged.
 *
 * P1 provides typed skeletons only. Nothing is wired into the x402 guard or
 * module yet; that is P2.
 */
@Module({
  providers: [ConcordiumClientAdapter, FacilitatorAdapter, RegistryService],
  exports: [ConcordiumClientAdapter, FacilitatorAdapter, RegistryService],
})
export class ConcordiumModule {}
