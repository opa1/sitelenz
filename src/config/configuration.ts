import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Network = 'testnet' | 'mainnet';

/**
 * `process.cwd()` rather than a `__dirname`-relative path: Procfile/platform
 * start commands (`node dist/src/main.js`) and `npm run start:dev` (ts-node
 * against `src/`) both run with the working directory set to the repo root,
 * but the two entry files sit at different depths from that root - a fixed
 * number of `../` segments can't reach package.json correctly from both.
 * `npm_package_version` isn't used because Procfile-style platforms invoke
 * the start command directly, not through `npm run`, so it wouldn't be set.
 */
function readPackageVersion(): string {
  try {
    const raw = readFileSync(join(process.cwd(), 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

// llama-3.3-70b-versatile has been removed from Groq's model catalog
// (confirmed via a live models.list() call - 404 model_not_found on every
// request). openai/gpt-oss-120b is Groq's current flagship large
// open-weight model and the closest replacement; override via GROQ_MODEL.
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';

/** Production values; a staging deployment overrides both. */
export const DEFAULT_PUBLIC_BASE_URL = 'https://api.sitelenz.online';
export const DEFAULT_CLOUDINARY_FOLDER = 'sitelenz';

/** Concordium testnet CAIP-2 id [C11]. The only network allowed during the hackathon. */
export const CONCORDIUM_TESTNET_NETWORK_ID =
  'ccd:4221332d34e1694168c2a0c0b3fd0f27';
/** Concordium mainnet CAIP-2 id [C11]. Config validation rejects it (guardrail 17). */
export const CONCORDIUM_MAINNET_NETWORK_ID =
  'ccd:9dd9ca4d19e9393877d2c44b70f89acb';

/**
 * Whether the Concordium integration is switched on. Lives in the config layer
 * so AppModule can decide, at module-definition time (before DI exists), whether
 * to import ConcordiumModule without reading process.env itself. Case-insensitive
 * to match Joi's boolean parsing in env.validation.ts.
 */
export function isConcordiumEnabled(): boolean {
  return (process.env.CONCORDIUM_ENABLED ?? '').trim().toLowerCase() === 'true';
}

export interface NetworkConfig {
  algorandNodeUrl: string;
  x402FacilitatorUrl: string;
  payToAddress: string;
  usdcAssetId: string;
}

export interface AppConfiguration {
  version: string;
  /** This deployment's public origin, without a trailing slash. */
  publicBaseUrl: string;
  network: Network;
  networks: Record<Network, NetworkConfig>;
  database: {
    url: string;
  };
  redis: {
    url: string;
    keyPrefix: string;
  };
  cloudinary: {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
    /** Root folder of every upload. */
    folder: string;
  };
  groq: {
    apiKey: string;
    model: string;
    visionModel: string;
  };
  webhook: {
    secret: string;
  };
  analysis: {
    cacheTtlHours: number;
    maxConcurrentAnalyses: number;
    timeoutMs: number;
    maxCapacityWaitMs: number;
  };
  /**
   * Fixed USD price per /v1/analyze/* endpoint, keyed by endpoint name
   * (matches AnalyzeEndpoint in src/analyze/analyze-job.interface.ts - kept
   * as a plain Record here rather than importing that type, so config stays
   * a leaf module with no dependency on feature code). Read by X402Guard via
   * the endpoint name each @SetAnalyzePrice-decorated route declares.
   */
  analyzePrices: Record<string, number>;
  /**
   * Concordium (testnet) settings. Every field except the defaults is empty
   * unless `enabled` is true - env.validation.ts enforces that. Secrets
   * (`sitelenzKey`, `sponsorKey`) are only ever read by the adapters.
   */
  concordium: ConcordiumConfig;
  identity: {
    cacheTtlSeconds: number;
  };
  rateLimits: {
    verifiedAgentPerMin: number;
  };
}

export interface ConcordiumConfig {
  enabled: boolean;
  network: string;
  grpcHost: string;
  grpcPort: number;
  grpcTls: boolean;
  /** Account A (SiteLenz): agent owner, x402 `payTo`, signs RegisterData. */
  sitelenzAccount: string;
  sitelenzKey: string;
  /** Account B (sponsor): x402 `extra.feePayer`. Must differ from A. */
  sponsorAccount: string;
  sponsorKey: string;
  asset: string;
  /** Atomic units of `asset` per 1 USD, used to convert ANALYZE_PRICE_*. */
  priceUnitsPerUsd: number;
  maxTimeoutSeconds: number;
  /** Lowest USD price of the Concordium option; 0 means no floor. */
  minPriceUsd: number;
  /** TEST ONLY (testnet): replaces the 60 s finalization wait. */
  finalizationTimeoutMs?: number;
  sponsorMinBalanceCcd: number;
  registryMcpUrl: string;
  registryNetwork: string;
  agentTokenId: string;
  explorerBase: string;
  /** The hosted SiteLenz MCP server, advertised in discovery. */
  mcpUrl: string;
}

export default (): AppConfiguration => ({
  version: readPackageVersion(),
  publicBaseUrl: process.env.PUBLIC_BASE_URL || DEFAULT_PUBLIC_BASE_URL,
  network: (process.env.NETWORK as Network) ?? 'testnet',
  networks: {
    testnet: {
      algorandNodeUrl: process.env.TESTNET_ALGORAND_NODE_URL ?? '',
      x402FacilitatorUrl: process.env.TESTNET_X402_FACILITATOR_URL ?? '',
      payToAddress: process.env.TESTNET_PAY_TO_ADDRESS ?? '',
      usdcAssetId: process.env.TESTNET_USDC_ASSET_ID ?? '',
    },
    mainnet: {
      algorandNodeUrl: process.env.MAINNET_ALGORAND_NODE_URL ?? '',
      x402FacilitatorUrl: process.env.MAINNET_X402_FACILITATOR_URL ?? '',
      payToAddress: process.env.MAINNET_PAY_TO_ADDRESS ?? '',
      usdcAssetId: process.env.MAINNET_USDC_ASSET_ID ?? '',
    },
  },
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  redis: {
    url: process.env.REDIS_URL ?? '',
    keyPrefix: process.env.REDIS_KEY_PREFIX ?? '',
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME ?? '',
    apiKey: process.env.CLOUDINARY_API_KEY ?? '',
    apiSecret: process.env.CLOUDINARY_API_SECRET ?? '',
    folder: process.env.CLOUDINARY_FOLDER || DEFAULT_CLOUDINARY_FOLDER,
  },
  groq: {
    apiKey: process.env.GROQ_API_KEY ?? '',
    model: process.env.GROQ_MODEL ?? DEFAULT_GROQ_MODEL,
    visionModel: process.env.GROQ_VISION_MODEL ?? DEFAULT_GROQ_VISION_MODEL,
  },
  webhook: {
    secret: process.env.WEBHOOK_SECRET ?? '',
  },
  analysis: {
    cacheTtlHours: Number(process.env.ANALYSIS_CACHE_TTL_HOURS ?? 48),
    maxConcurrentAnalyses: Number(process.env.MAX_CONCURRENT_ANALYSES ?? 3),
    timeoutMs: Number(process.env.ANALYSIS_TIMEOUT_MS ?? 120000),
    maxCapacityWaitMs: Number(process.env.MAX_CAPACITY_WAIT_MS ?? 900000),
  },
  analyzePrices: {
    technology: Number(process.env.ANALYZE_PRICE_TECHNOLOGY),
    seo: Number(process.env.ANALYZE_PRICE_SEO),
    security: Number(process.env.ANALYZE_PRICE_SECURITY),
    business: Number(process.env.ANALYZE_PRICE_BUSINESS),
    'ux-accessibility': Number(process.env.ANALYZE_PRICE_UX_ACCESSIBILITY),
    screenshots: Number(process.env.ANALYZE_PRICE_SCREENSHOTS),
    performance: Number(process.env.ANALYZE_PRICE_PERFORMANCE),
    'ai-summary': Number(process.env.ANALYZE_PRICE_AI_SUMMARY),
    standard: Number(process.env.ANALYZE_PRICE_STANDARD),
    full: Number(process.env.ANALYZE_PRICE_FULL),
  },
  concordium: {
    enabled: isConcordiumEnabled(),
    network: process.env.CONCORDIUM_NETWORK ?? '',
    grpcHost: process.env.CONCORDIUM_GRPC_HOST ?? 'grpc.testnet.concordium.com',
    grpcPort: Number(process.env.CONCORDIUM_GRPC_PORT ?? 20000),
    grpcTls: (process.env.CONCORDIUM_GRPC_TLS ?? 'true') !== 'false',
    sitelenzAccount: process.env.CONCORDIUM_SITELENZ_ACCOUNT ?? '',
    sitelenzKey: process.env.CONCORDIUM_SITELENZ_KEY ?? '',
    sponsorAccount: process.env.CONCORDIUM_SPONSOR_ACCOUNT ?? '',
    sponsorKey: process.env.CONCORDIUM_SPONSOR_KEY ?? '',
    asset: process.env.CONCORDIUM_ASSET ?? 'CCD',
    priceUnitsPerUsd: Number(process.env.CONCORDIUM_PRICE_UNITS_PER_USD ?? 0),
    maxTimeoutSeconds: Number(process.env.CONCORDIUM_MAX_TIMEOUT_SECONDS ?? 0),
    minPriceUsd: Number(process.env.CONCORDIUM_MIN_PRICE_USD || 0),
    finalizationTimeoutMs: process.env.CONCORDIUM_FINALIZATION_TIMEOUT_MS
      ? Number(process.env.CONCORDIUM_FINALIZATION_TIMEOUT_MS)
      : undefined,
    sponsorMinBalanceCcd: Number(
      process.env.CONCORDIUM_SPONSOR_MIN_BALANCE_CCD ?? 0,
    ),
    registryMcpUrl:
      process.env.CONCORDIUM_REGISTRY_MCP_URL ??
      'https://agent-registry-mcp.concordium.com/mcp',
    registryNetwork: process.env.CONCORDIUM_REGISTRY_NETWORK ?? 'testnet',
    agentTokenId: process.env.CONCORDIUM_AGENT_TOKEN_ID ?? '',
    explorerBase:
      process.env.CONCORDIUM_EXPLORER_BASE ?? 'https://ccdexplorer.io/testnet',
    mcpUrl:
      process.env.SITELENZ_MCP_URL ?? 'https://mcp-staging.sitelenz.online/mcp',
  },
  identity: {
    cacheTtlSeconds: Number(process.env.IDENTITY_CACHE_TTL_SECONDS ?? 600),
  },
  rateLimits: {
    verifiedAgentPerMin: Number(
      process.env.RATE_LIMIT_VERIFIED_AGENT_PER_MIN ?? 30,
    ),
  },
});
