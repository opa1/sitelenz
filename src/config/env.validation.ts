import * as Joi from 'joi';
import {
  CONCORDIUM_MAINNET_NETWORK_ID,
  CONCORDIUM_TESTNET_NETWORK_ID,
  DEFAULT_CLOUDINARY_FOLDER,
  DEFAULT_GROQ_MODEL,
  DEFAULT_GROQ_VISION_MODEL,
  DEFAULT_PUBLIC_BASE_URL,
} from './configuration';

// Deployment prep: only the ACTIVE network's core fields (node URL, payTo,
// USDC asset id) are required at boot - this is what lets NETWORK be the
// only thing that changes between a testnet and a mainnet deploy. The
// inactive network's fields stay optional so e.g. a mainnet deploy doesn't
// also need testnet values filled in.
const requiredForNetwork = (network: 'testnet' | 'mainnet') =>
  Joi.string().when('NETWORK', {
    is: network,
    then: Joi.string().required(),
    otherwise: Joi.string().allow('').optional(),
  });

// Concordium (hackathon, testnet only). Every key below is optional while
// CONCORDIUM_ENABLED is not "true", so the app boots exactly as before with no
// Concordium config at all. When it is "true", the keys without a safe default
// become required. Nothing here imports the Concordium SDK (guardrail 15), so
// addresses and keys are checked by shape only.
// A blank `CONCORDIUM_ENABLED=` line means off, same as unset.
const concordiumEnabled = Joi.boolean().truthy('true').falsy('false').allow('');
const requiredWhenConcordium = (schema: Joi.Schema) =>
  Joi.when('CONCORDIUM_ENABLED', {
    is: true,
    then: schema.required(),
    otherwise: Joi.any().optional(),
  });
// Base58check account address: 45-55 chars from the base58 alphabet.
const concordiumAddress = Joi.string().pattern(/^[1-9A-HJ-NP-Za-km-z]{45,55}$/);
// Ed25519 private key as 64 hex characters (what buildBasicAccountSigner takes).
// The message deliberately omits the value: Joi's default text echoes it, and a
// key must never reach a log or an error (guardrail 16).
const concordiumKey = Joi.string()
  .pattern(/^[0-9a-fA-F]{64}$/)
  .messages({
    'string.pattern.base': '{{#label}} must be 64 hexadecimal characters',
    'string.empty': '{{#label}} must not be empty',
  });

export const envValidationSchema = Joi.object({
  PORT: Joi.number().default(3002),
  // The public origin written into discovery documents and the OpenAPI server
  // list: scheme and host only, no path and no trailing slash.
  PUBLIC_BASE_URL: Joi.string()
    .uri({ scheme: ['https', 'http'] })
    .pattern(/^https?:\/\/[^/?#]+$/)
    .empty('')
    .default(DEFAULT_PUBLIC_BASE_URL),
  NETWORK: Joi.string().valid('testnet', 'mainnet').default('testnet'),

  TESTNET_ALGORAND_NODE_URL: requiredForNetwork('testnet'),
  TESTNET_X402_FACILITATOR_URL: Joi.string().allow('').optional(),
  TESTNET_PAY_TO_ADDRESS: requiredForNetwork('testnet'),
  TESTNET_USDC_ASSET_ID: requiredForNetwork('testnet'),

  MAINNET_ALGORAND_NODE_URL: requiredForNetwork('mainnet'),
  MAINNET_X402_FACILITATOR_URL: Joi.string().allow('').optional(),
  MAINNET_PAY_TO_ADDRESS: requiredForNetwork('mainnet'),
  MAINNET_USDC_ASSET_ID: requiredForNetwork('mainnet'),

  DATABASE_URL: Joi.string().required(),
  REDIS_URL: Joi.string().required(),
  // Namespaces every BullMQ key this app writes - required when Redis is a
  // shared instance across multiple apps (see queue.module.ts), optional
  // for a dedicated Redis where BullMQ's own default prefix is fine.
  REDIS_KEY_PREFIX: Joi.string().allow('').default(''),

  CLOUDINARY_CLOUD_NAME: Joi.string().required(),
  CLOUDINARY_API_KEY: Joi.string().required(),
  CLOUDINARY_API_SECRET: Joi.string().required(),
  // Root folder for uploads, so deployments sharing an account stay apart.
  CLOUDINARY_FOLDER: Joi.string()
    .pattern(/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/)
    .empty('')
    .default(DEFAULT_CLOUDINARY_FOLDER),

  GROQ_API_KEY: Joi.string().required(),
  GROQ_MODEL: Joi.string().default(DEFAULT_GROQ_MODEL),
  GROQ_VISION_MODEL: Joi.string().default(DEFAULT_GROQ_VISION_MODEL),

  WEBHOOK_SECRET: Joi.string().required(),

  ANALYSIS_CACHE_TTL_HOURS: Joi.number().default(48),
  MAX_CONCURRENT_ANALYSES: Joi.number().default(3),
  ANALYSIS_TIMEOUT_MS: Joi.number().default(120000),
  MAX_CAPACITY_WAIT_MS: Joi.number().default(900000),

  // Per-endpoint x402 prices (USD) - one var per /v1/analyze/* endpoint so
  // pricing can change via env var + restart, with no code/redeploy needed.
  ANALYZE_PRICE_TECHNOLOGY: Joi.number().positive().required(),
  ANALYZE_PRICE_SEO: Joi.number().positive().required(),
  ANALYZE_PRICE_SECURITY: Joi.number().positive().required(),
  ANALYZE_PRICE_BUSINESS: Joi.number().positive().required(),
  ANALYZE_PRICE_UX_ACCESSIBILITY: Joi.number().positive().required(),
  ANALYZE_PRICE_SCREENSHOTS: Joi.number().positive().required(),
  ANALYZE_PRICE_PERFORMANCE: Joi.number().positive().required(),
  ANALYZE_PRICE_AI_SUMMARY: Joi.number().positive().required(),
  ANALYZE_PRICE_STANDARD: Joi.number().positive().required(),
  ANALYZE_PRICE_FULL: Joi.number().positive().required(),

  // --- Concordium (testnet only) ---------------------------------------------
  CONCORDIUM_ENABLED: concordiumEnabled.default(false),
  // Only the testnet id is accepted; the mainnet id is rejected explicitly.
  CONCORDIUM_NETWORK: requiredWhenConcordium(
    Joi.string()
      .valid(CONCORDIUM_TESTNET_NETWORK_ID)
      .invalid(CONCORDIUM_MAINNET_NETWORK_ID),
  ),
  CONCORDIUM_GRPC_HOST: Joi.string().default('grpc.testnet.concordium.com'),
  CONCORDIUM_GRPC_PORT: Joi.number().port().default(20000),
  CONCORDIUM_GRPC_TLS: Joi.boolean()
    .truthy('true')
    .falsy('false')
    .default(true),
  // Account A (SiteLenz): agent owner, x402 payTo.
  CONCORDIUM_SITELENZ_ACCOUNT: requiredWhenConcordium(concordiumAddress),
  CONCORDIUM_SITELENZ_KEY: requiredWhenConcordium(concordiumKey),
  // Account B (sponsor, x402 feePayer): must differ from A (spec rule 9, C15).
  CONCORDIUM_SPONSOR_ACCOUNT: requiredWhenConcordium(
    concordiumAddress.invalid(Joi.ref('CONCORDIUM_SITELENZ_ACCOUNT')),
  ).messages({
    'any.invalid':
      'CONCORDIUM_SPONSOR_ACCOUNT must differ from CONCORDIUM_SITELENZ_ACCOUNT (feePayer must not equal payTo)',
  }),
  CONCORDIUM_SPONSOR_KEY: requiredWhenConcordium(concordiumKey),
  CONCORDIUM_ASSET: Joi.string().default('CCD'),
  CONCORDIUM_PRICE_UNITS_PER_USD: requiredWhenConcordium(
    Joi.number().integer().positive(),
  ),
  // Integer greater than 5: the x402 client sets expiry to now + this - 5 (C20).
  CONCORDIUM_MAX_TIMEOUT_SECONDS: requiredWhenConcordium(
    Joi.number().integer().greater(5),
  ),
  CONCORDIUM_SPONSOR_MIN_BALANCE_CCD: requiredWhenConcordium(
    Joi.number().min(0),
  ),
  // Lowest USD price of the Concordium option; the catalog price applies when
  // it is higher. A blank line means 0 (no floor). Algorand is never affected.
  CONCORDIUM_MIN_PRICE_USD: Joi.number().min(0).empty('').default(0),
  // TEST ONLY: shortens the settlement's finalization wait, to force the
  // unconfirmed (202 + reconcile) path. Refused unless the network is testnet.
  // Deliberately absent from every env example.
  CONCORDIUM_FINALIZATION_TIMEOUT_MS: Joi.when('CONCORDIUM_NETWORK', {
    is: Joi.string().valid(CONCORDIUM_TESTNET_NETWORK_ID).required(),
    then: Joi.number().integer().min(1),
    otherwise: Joi.forbidden(),
  }),
  CONCORDIUM_REGISTRY_MCP_URL: Joi.string()
    .uri({ scheme: ['https'] })
    .default('https://agent-registry-mcp.concordium.com/mcp'),
  // The hosted registry MCP defaults to mainnet [C48]; we always pass testnet.
  CONCORDIUM_REGISTRY_NETWORK: Joi.string().valid('testnet').default('testnet'),
  // Set after registration in P3, so it is never required here.
  CONCORDIUM_AGENT_TOKEN_ID: Joi.string().allow('').optional(),
  CONCORDIUM_EXPLORER_BASE: Joi.string()
    .uri({ scheme: ['https'] })
    .default('https://ccdexplorer.io/testnet'),
  IDENTITY_CACHE_TTL_SECONDS: Joi.number().integer().min(0).default(600),
  RATE_LIMIT_VERIFIED_AGENT_PER_MIN: Joi.number().integer().min(1).default(30),
});
