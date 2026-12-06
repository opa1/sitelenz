import type { ConcordiumConfig } from '../config/configuration';
import { concordiumQuote, formatMicro } from '../x402/atomic-amount';

/**
 * Prices and Concordium sections for the discovery outputs. Every price comes
 * from the configured endpoint prices (ANALYZE_PRICE_*); nothing here carries a
 * number of its own, so a price change cannot leave a discovery file behind.
 */

export type EndpointPrices = Record<string, number>;

/** `$0.80`, `$0.01`, `$0.002`: at least two decimals, more only when needed. */
export function formatUsd(price: number): string {
  const text = String(price);
  return Number.isInteger(price * 100) ? price.toFixed(2) : text;
}

export const dollars = (price: number): string => `$${formatUsd(price)}`;

export function priceRange(prices: EndpointPrices): {
  min: number;
  max: number;
} {
  const values = Object.values(prices);
  return { min: Math.min(...values), max: Math.max(...values) };
}

/** The same order the endpoints have always been listed in. */
export const LLMS_ORDER = [
  'full',
  'standard',
  'ai-summary',
  'performance',
  'technology',
  'seo',
  'security',
  'business',
  'ux-accessibility',
  'screenshots',
] as const;

export interface ConcordiumDiscovery {
  network: string;
  paymentOption: {
    protocol: 'x402';
    asset: string;
    sponsoredFees: true;
    payTo: string;
    unitsPerUsd: number;
    minPriceUsd: number;
  };
  prices: Array<{
    endpoint: string;
    usd: string;
    /** The USD price used (after the floor). */
    priceUsd: string;
    /** What the Concordium offer asks, in micro-units; floored. */
    microCcd: string;
    ccd: string;
  }>;
  agent: {
    tokenId: string;
    registry: string;
    registryNetwork: string;
    badgeCheck: string;
  };
  agentCard: string;
  mcp: string;
  proofs: { stored: string; verify: string };
}

/** Returned only for a deployment with Concordium on. */
export function concordiumDiscovery(
  config: ConcordiumConfig,
  baseUrl: string,
  prices: EndpointPrices,
  networkId: string,
): ConcordiumDiscovery {
  return {
    network: networkId,
    paymentOption: {
      protocol: 'x402',
      asset: config.asset,
      sponsoredFees: true,
      payTo: config.sitelenzAccount,
      unitsPerUsd: config.priceUnitsPerUsd,
      minPriceUsd: config.minPriceUsd,
    },
    prices: LLMS_ORDER.map((endpoint) => ({
      endpoint: `/v1/analyze/${endpoint}`,
      usd: dollars(prices[endpoint]),
      priceUsd: concordiumQuote(prices[endpoint], config).priceUsd,
      microCcd: concordiumQuote(prices[endpoint], config).amount,
      ccd: formatMicro(concordiumQuote(prices[endpoint], config).amount),
    })),
    agent: {
      tokenId: config.agentTokenId,
      registry: '<12802,0>',
      registryNetwork: config.registryNetwork,
      badgeCheck:
        'https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9V3C49yuXdooQF4fSA',
    },
    agentCard: `${baseUrl}/.well-known/agent-card.v2.json`,
    mcp: config.mcpUrl,
    proofs: {
      stored: `${baseUrl}/v1/proofs/{analyzeJobId}`,
      verify: `${baseUrl}/v1/proofs/verify`,
    },
  };
}

/** The llms.txt section; absent entirely with the flag off. */
export function concordiumLlmsSection(c: ConcordiumDiscovery): string {
  const rows = c.prices
    .map(
      (p) =>
        `POST ${p.endpoint} - ${p.usd} (${p.ccd} ${c.paymentOption.asset})`,
    )
    .join('\n');
  return `
## Concordium (${c.agent.registryNetwork})

Network: ${c.network}
Payment: x402 in ${c.paymentOption.asset}; fees are sponsored, so the payer needs no extra CCD for fees. payTo: ${c.paymentOption.payTo}
Agent token: ${c.agent.tokenId} in registry ${c.agent.registry} (badge check: ${c.agent.badgeCheck})
Agent Card: ${c.agentCard}
MCP server: ${c.mcp}
Proofs (free): GET ${c.proofs.stored} and POST ${c.proofs.verify}

Prices in ${c.paymentOption.asset}:
${rows}
`;
}
