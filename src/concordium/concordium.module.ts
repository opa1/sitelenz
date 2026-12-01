import { Module } from '@nestjs/common';
import { ConcordiumClientAdapter } from './concordium-client.adapter';
import { ConcordiumHealthService } from './concordium-health.service';
import { ConcordiumPaymentStore } from './concordium-payment.store';
import { FacilitatorAdapter } from './facilitator.adapter';
import { PayerIdentityService } from './payer-identity.service';
import { RegistryService } from './registry.service';

/**
 * Concordium integration (hackathon, testnet). It is imported ONLY when
 * `CONCORDIUM_ENABLED=true` (AppModule, X402Module and HealthModule check
 * `isConcordiumEnabled`), so with the flag off none of these providers exist and
 * the app is unchanged.
 */
@Module({
  providers: [
    ConcordiumPaymentStore,
    ConcordiumClientAdapter,
    FacilitatorAdapter,
    RegistryService,
    ConcordiumHealthService,
    PayerIdentityService,
  ],
  exports: [
    ConcordiumPaymentStore,
    ConcordiumClientAdapter,
    FacilitatorAdapter,
    RegistryService,
    ConcordiumHealthService,
    PayerIdentityService,
  ],
})
export class ConcordiumModule {}
