import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DiscoveryController as AnalyzeCatalogController } from '../analyze/discovery.controller';
import { AppConfigService } from '../config';
import { WellKnownController } from '../well-known/well-known.controller';
import { DiscoveryController } from './discovery.controller';

// The real constants pull in an ESM-only package that Jest cannot load.
jest.mock('../x402/x402.constants', () => ({
  ALGORAND_MAINNET_NETWORK: 'algorand:mainnet',
  ALGORAND_TESTNET_NETWORK:
    'algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
  X402_GLOBAL_CHALLENGE_TAG: 'x402-global-challenge',
}));

const root = process.cwd();
const BASE = 'https://api.sitelenz.online';

/** The prices the baselines were captured with (production's). */
const BASELINE_PRICES = {
  technology: 0.002,
  seo: 0.003,
  security: 0.002,
  business: 0.003,
  'ux-accessibility': 0.008,
  screenshots: 0.01,
  performance: 0.015,
  'ai-summary': 0.035,
  standard: 0.4,
  full: 0.8,
};
/** Other prices, to show nothing is fixed in the code. */
const STAGING_PRICES = { ...BASELINE_PRICES, technology: 0.0015, full: 1.25 };
const STAGING = 'https://staging.sitelenz.online';

const CONCORDIUM = {
  enabled: true,
  asset: 'CCD',
  sitelenzAccount: '4AccountA',
  priceUnitsPerUsd: 394_000_000,
  minPriceUsd: 0,
  registryNetwork: 'testnet',
  agentTokenId: '1597',
  mcpUrl: 'https://mcp.example/mcp',
};

async function start(
  prices: Record<string, number>,
  concordium: boolean,
  baseUrl = BASE,
  overrides: Partial<typeof CONCORDIUM> = {},
): Promise<NestFastifyApplication> {
  const config = {
    publicBaseUrl: baseUrl,
    concordiumEnabled: concordium,
    concordium: { ...CONCORDIUM, ...overrides, enabled: concordium },
    analyzePrices: prices,
    network: 'testnet',
    activeNetworkConfig: {
      usdcAssetId: '10458941',
      payToAddress:
        '4VTA7GOXOXDB2AZTRDZSJZ4PXW7FUFSFYFE4XJDX7GPRKE7E5B57AX5K5M',
    },
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [
      DiscoveryController,
      WellKnownController,
      AnalyzeCatalogController,
    ],
    providers: [{ provide: AppConfigService, useValue: config }],
  }).compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter(),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

const PATHS = [
  '/llms.txt',
  '/.well-known/agent.json',
  '/.well-known/ai-plugin.json',
  '/.well-known/mcp.json',
  '/.well-known/x402',
  '/v1/analyze',
  '/?format=json',
  '/?format=html',
];

async function outputs(app: NestFastifyApplication) {
  const found: Record<string, string> = {};
  for (const path of PATHS) {
    // The baselines were captured with this Host header.
    const res = await app.inject({
      method: 'GET',
      url: path,
      headers: { host: 'localhost:3002' },
    });
    expect(res.statusCode).toBe(200);
    found[path] = res.body;
  }
  return found;
}

/** Every dollar amount a text advertises, e.g. "0.002" from "$0.002". */
const advertised = (text: string): number[] =>
  [...text.matchAll(/\$([0-9]+(?:\.[0-9]+)?)/g)].map((m) => Number(m[1]));

describe('advertised prices follow the configured prices', () => {
  let app: NestFastifyApplication;
  let found: Record<string, string>;
  beforeAll(async () => {
    app = await start(STAGING_PRICES, false);
    found = await outputs(app);
  });
  afterAll(() => app.close());

  const configured = new Set(Object.values(STAGING_PRICES));

  it.each(PATHS)('%s advertises only configured prices', (path) => {
    for (const price of advertised(found[path])) {
      expect(configured).toContain(price);
    }
  });

  it('shows technology at its configured 0.0015 in every list', () => {
    expect(found['/llms.txt']).toContain(
      'POST /v1/analyze/technology - $0.0015',
    );
    expect(found['/.well-known/mcp.json']).toContain('"price":"$0.0015"');
    expect(found['/v1/analyze']).toContain('"price":"$0.0015"');
    expect(found['/.well-known/x402']).toContain('$0.0015');
    expect(found['/.well-known/x402']).toContain('"amount":"1500"');
  });

  it('derives the range in the agent card and the plugin from the prices', () => {
    expect(JSON.parse(found['/.well-known/agent.json'])).toMatchObject({
      pricing: { min: 0.0015, max: 1.25 },
    });
    expect(found['/.well-known/ai-plugin.json']).toContain(
      'from $0.0015 (single analyzer) to $1.25',
    );
  });

  it('lists every endpoint in llms.txt and mcp.json at its configured price', () => {
    for (const [name, price] of Object.entries(STAGING_PRICES)) {
      const shown = /^\d+(\.\d{1,2})?$/.test(String(price))
        ? price.toFixed(2)
        : String(price);
      expect(found['/llms.txt']).toContain(
        `POST /v1/analyze/${name} - $${shown}`,
      );
      expect(found['/.well-known/mcp.json']).toContain(
        `"endpoint":"/v1/analyze/${name}","price":"$${shown}"`,
      );
    }
  });
});

describe('with Concordium off', () => {
  const baseline = (name: string) =>
    readFileSync(join(root, 'docs/baseline/pre-p1', name), 'utf8');
  let app: NestFastifyApplication;
  let found: Record<string, string>;
  beforeAll(async () => {
    app = await start(BASELINE_PRICES, false);
    found = await outputs(app);
  });
  afterAll(() => app.close());

  it.each(PATHS)('%s has no Concordium text', (path) => {
    expect(found[path]).not.toMatch(/concordium|\bccd\b|\bcis-?8004\b|1597/i);
  });

  it.each([
    ['/llms.txt', 'llms-txt.body'],
    ['/.well-known/agent.json', 'well-known-agent.body'],
    ['/.well-known/ai-plugin.json', 'well-known-ai-plugin.body'],
    ['/.well-known/mcp.json', 'well-known-mcp.body'],
    ['/.well-known/x402', 'well-known-x402.body'],
    ['/v1/analyze', 'v1-analyze.body'],
    ['/?format=json', 'root.body'],
  ])(
    '%s is byte-identical to the baseline at the same prices',
    (path, file) => {
      expect(found[path]).toBe(baseline(file));
    },
  );
});

describe('with Concordium on', () => {
  let app: NestFastifyApplication;
  let found: Record<string, string>;
  beforeAll(async () => {
    app = await start(STAGING_PRICES, true, STAGING);
    found = await outputs(app);
  });
  afterAll(() => app.close());

  it('adds the Concordium section to llms.txt, with CCD prices from the config', () => {
    const text = found['/llms.txt'];
    expect(text).toContain('## Concordium (testnet)');
    expect(text).toContain('ccd:4221332d34e1694168c2a0c0b3fd0f27');
    expect(text).toContain('Agent token: 1597');
    expect(text).toContain(`${STAGING}/.well-known/agent-card.v2.json`);
    expect(text).toContain('https://mcp.example/mcp');
    expect(text).toContain(`${STAGING}/v1/proofs/verify`);
    // price x 394 CCD per USD
    expect(text).toContain('POST /v1/analyze/technology - $0.0015 (0.591 CCD)');
    expect(text).toContain('POST /v1/analyze/full - $1.25 (492.5 CCD)');
  });

  it('adds it to the agent json, mcp json and plugin, and links it from the landing', () => {
    expect(JSON.parse(found['/.well-known/agent.json'])).toMatchObject({
      concordium: {
        agent: { tokenId: '1597' },
        mcp: 'https://mcp.example/mcp',
      },
    });
    expect(JSON.parse(found['/.well-known/mcp.json'])).toMatchObject({
      concordium: { network: 'ccd:4221332d34e1694168c2a0c0b3fd0f27' },
    });
    expect(found['/.well-known/ai-plugin.json']).toContain('CCD on Concordium');
    expect(JSON.parse(found['/?format=json'])).toMatchObject({
      concordium: { agentCard: `${STAGING}/.well-known/agent-card.v2.json` },
    });
    expect(found['/?format=html']).toContain('agent-card.v2.json');
  });

  it('still advertises only configured prices', () => {
    const configured = new Set(Object.values(STAGING_PRICES));
    for (const path of PATHS) {
      for (const price of advertised(found[path])) {
        expect(configured).toContain(price);
      }
    }
  });
});

describe('with Concordium on and a price floor', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    app = await start(STAGING_PRICES, true, STAGING, { minPriceUsd: 0.035 });
  });
  afterAll(() => app.close());

  const get = async (url: string) =>
    (
      await app.inject({
        method: 'GET',
        url,
        headers: { host: 'localhost:3002' },
      })
    ).body;

  it('shows the floored CCD amount in the catalog, next to the unfloored USD price', async () => {
    const { endpoints } = JSON.parse(await get('/v1/analyze')) as {
      endpoints: Array<{
        path: string;
        price: string;
        concordium: { amount: string; amountCcd: string };
      }>;
    };
    const technology = endpoints.find((e) => e.path.endsWith('/technology'));
    expect(technology).toMatchObject({
      price: '$0.0015',
      concordium: {
        amount: '13790000',
        amountCcd: '13.79',
        priceUsd: '0.035',
        unitsPerUsd: '394000000',
        configuredPriceUsd: '0.0015',
      },
    });
    // above the floor: unchanged
    const full = endpoints.find((e) => e.path.endsWith('/full'));
    expect(full?.concordium.amount).toBe('492500000');
  });

  it('shows it in llms.txt and the discovery json, and leaves the Algorand prices alone', async () => {
    const text = await get('/llms.txt');
    expect(text).toContain('POST /v1/analyze/technology - $0.0015 (13.79 CCD)');
    const mcp = JSON.parse(await get('/.well-known/mcp.json')) as {
      concordium: { prices: Array<{ endpoint: string; microCcd: string }> };
    };
    expect(
      mcp.concordium.prices.find((p) => p.endpoint.endsWith('/technology'))
        ?.microCcd,
    ).toBe('13790000');
    expect(await get('/.well-known/x402')).toContain(
      String.fromCharCode(34) +
        'amount' +
        String.fromCharCode(34) +
        ':' +
        String.fromCharCode(34) +
        '1500' +
        String.fromCharCode(34),
    );
  });
});
