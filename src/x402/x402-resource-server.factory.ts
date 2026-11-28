import { x402ResourceServer, HTTPFacilitatorClient } from '@x402/core/server';
import type { Network } from '@x402/core/types';
import { ExactAvmScheme } from '@x402/avm/exact/server';
import type { AppConfigService } from '../config';
import type { FacilitatorAdapter } from '../concordium/facilitator.adapter';
import { toAtomicAmount } from './atomic-amount';
import {
  ALGORAND_MAINNET_NETWORK,
  ALGORAND_TESTNET_NETWORK,
} from './x402.constants';

/**
 * Builds the x402 resource server. With `CONCORDIUM_ENABLED=false` this is the
 * Algorand-only construction, unchanged. When enabled it adds the in-process
 * Concordium facilitator and scheme beside it (ledger C35, C36).
 */
export async function createResourceServer(
  appConfigService: AppConfigService,
  concordiumFacilitator?: FacilitatorAdapter,
): Promise<x402ResourceServer> {
  const facilitatorClient = new HTTPFacilitatorClient({
    url: appConfigService.x402FacilitatorUrl,
  });
  const network =
    appConfigService.network === 'mainnet'
      ? ALGORAND_MAINNET_NETWORK
      : ALGORAND_TESTNET_NETWORK;

  if (!appConfigService.concordiumEnabled) {
    const resourceServer = new x402ResourceServer(facilitatorClient);
    resourceServer.register(network, new ExactAvmScheme());
    await resourceServer.initialize();
    return resourceServer;
  }

  if (!concordiumFacilitator) {
    throw new Error(
      'CONCORDIUM_ENABLED=true but the Concordium facilitator is not provided',
    );
  }
  const concordium = appConfigService.concordium;
  const concordiumNetwork = concordium.network as Network;
  // Fail at boot, not on a paid request, if any price cannot be converted.
  for (const price of Object.values(appConfigService.analyzePrices)) {
    toAtomicAmount(price, concordium.priceUnitsPerUsd);
  }

  // The Algorand client comes first, so it takes precedence for its networks.
  const resourceServer = new x402ResourceServer([
    facilitatorClient,
    await concordiumFacilitator.getFacilitatorClient(),
  ]);
  resourceServer.register(network, new ExactAvmScheme());
  resourceServer.register(
    concordiumNetwork,
    await concordiumFacilitator.createServerScheme(),
  );
  await resourceServer.initialize();

  // initialize() succeeds if ANY facilitator answers. Without this check an
  // unreachable Algorand facilitator would no longer stop the boot.
  if (!resourceServer.getSupportedKind(2, network, 'exact')) {
    throw new Error(`No facilitator supports exact payments on ${network}`);
  }
  // Also catches another facilitator claiming the Concordium network first.
  const kind = resourceServer.getSupportedKind(2, concordiumNetwork, 'exact');
  if (kind?.extra?.feePayer !== concordium.sponsorAccount) {
    throw new Error(
      `The facilitator for ${concordiumNetwork} is not the local sponsor (Account B)`,
    );
  }
  return resourceServer;
}
