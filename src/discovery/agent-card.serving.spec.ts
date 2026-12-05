import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { get, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { AppConfigService } from '../config';
import { AgentCardV2Controller } from './agent-card-v2.controller';
import { DiscoveryController } from './discovery.controller';
import {
  AGENT_CARD_FILE,
  AGENT_CARD_V2_FILE,
  loadRegisteredAgentCard,
} from './registered-agent-card';

const root = join(__dirname, '../..');
const file = readFileSync(join(root, AGENT_CARD_FILE));
const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');
// The discovery path.
const PATH = '/.well-known/agent-card.json';
const V2_PATH = '/.well-known/agent-card.v2.json';
const v2 = readFileSync(join(root, AGENT_CARD_V2_FILE));

interface Raw {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

async function start(concordiumEnabled: boolean, publicBaseUrl: string) {
  const moduleRef = await Test.createTestingModule({
    // As DiscoveryModule registers them.
    controllers: concordiumEnabled
      ? [DiscoveryController, AgentCardV2Controller]
      : [DiscoveryController],
    providers: [
      {
        provide: AppConfigService,
        useValue: {
          publicBaseUrl,
          concordiumEnabled,
          // The prices the baselines were captured with.
          analyzePrices: {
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
          },
          concordium: {
            asset: 'CCD',
            sitelenzAccount: 'A',
            priceUnitsPerUsd: 394000000,
            minPriceUsd: 0,
            registryNetwork: 'testnet',
            agentTokenId: '1597',
            mcpUrl: 'https://mcp.example/mcp',
          },
        },
      },
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({ trustProxy: true }),
  );
  // The plugins main.ts registers that see this response.
  await app.register(fastifyCors, { origin: '*' });
  await app.register(fastifyStatic, { root: join(root, 'public') });
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;

  // node:http, not fetch: fetch would decompress and hide an encoded body.
  const request = (headers: Record<string, string> = {}, path = PATH) =>
    new Promise<Raw>((resolve, reject) => {
      get({ host: '127.0.0.1', port, path, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      }).on('error', reject);
    });
  return { app, request };
}

describe('Agent Card serving, Concordium on', () => {
  let server: Awaited<ReturnType<typeof start>>;
  beforeAll(async () => {
    server = await start(true, 'https://staging.sitelenz.online');
  });
  afterAll(() => server.app.close());

  it('sha256(served bytes) == sha256(version 2 file)', async () => {
    const res = await server.request();
    expect(res.status).toBe(200);
    expect(sha256(res.body)).toBe(sha256(v2));
    expect(res.body.equals(v2)).toBe(true);
    expect(res.headers['content-length']).toBe(String(v2.length));
  });

  it('serves the hash that set-uri put on chain', async () => {
    const { parameter } = JSON.parse(
      readFileSync(join(root, 'agent-card/set-uri.json'), 'utf8'),
    ) as { parameter: string };
    // The parameter ends with the 32 byte metadata hash.
    const res = await server.request();
    expect(sha256(res.body)).toBe(parameter.slice(-64));
  });

  it.each(['gzip', 'br', 'deflate', 'zstd', 'gzip, deflate, br, zstd', '*'])(
    'sends the same unencoded bytes when asked for %s',
    async (encoding) => {
      const res = await server.request({ 'accept-encoding': encoding });
      expect(res.headers['content-encoding']).toBeUndefined();
      expect(sha256(res.body)).toBe(sha256(v2));
    },
  );

  it.each([
    ['a browser', { accept: 'text/html', 'user-agent': 'Mozilla/5.0' }],
    ['another origin', { origin: 'https://elsewhere.example' }],
    ['a range request', { range: 'bytes=0-9' }],
  ])('sends the whole file to %s', async (_label, headers) => {
    const res = await server.request(headers);
    expect(res.status).toBe(200);
    expect(res.body.equals(v2)).toBe(true);
  });

  it('is JSON and forbids transformation', async () => {
    const { headers } = await server.request();
    expect(headers['content-type']).toMatch(/^application\/json/);
    expect(headers['cache-control']).toBe('no-transform');
  });
});

describe('Agent Card version 2, Concordium on', () => {
  let server: Awaited<ReturnType<typeof start>>;
  beforeAll(async () => {
    server = await start(true, 'https://staging.sitelenz.online');
  });
  afterAll(() => server.app.close());

  it.each(['identity', 'gzip, deflate, br, zstd', '*'])(
    'serves the committed bytes, unencoded, when asked for %s',
    async (encoding) => {
      const res = await server.request(
        { 'accept-encoding': encoding },
        V2_PATH,
      );
      expect(res.status).toBe(200);
      expect(sha256(res.body)).toBe(sha256(v2));
      expect(res.headers['content-length']).toBe(String(v2.length));
      expect(res.headers['content-encoding']).toBeUndefined();
      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expect(res.headers['cache-control']).toBe('no-transform');
    },
  );

  it('serves the same bytes as the discovery path', async () => {
    const [discovery, versioned] = await Promise.all([
      server.request(),
      server.request({}, V2_PATH),
    ]);
    expect(versioned.body.equals(discovery.body)).toBe(true);
  });

  it('applies the origin guard to version 2', () => {
    expect(() =>
      loadRegisteredAgentCard(
        'https://api.sitelenz.online',
        AGENT_CARD_V2_FILE,
      ),
    ).toThrow(AGENT_CARD_V2_FILE);
  });
});

describe('DiscoveryModule', () => {
  it.each([
    ['true', 2],
    ['false', 1],
  ])('with Concordium enabled=%s has %i controller(s)', (flag, count) => {
    jest.isolateModules(() => {
      // The real config module validates the whole environment on import.
      jest.doMock('../config', () => ({
        isConcordiumEnabled: () => flag === 'true',
        AppConfigService: class {},
      }));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const loaded = require('./discovery.module') as {
        DiscoveryModule: object;
      };
      expect(
        Reflect.getMetadata('controllers', loaded.DiscoveryModule),
      ).toHaveLength(count);
      jest.dontMock('../config');
    });
  });
});

describe('Agent Card origin guard', () => {
  it('boots when the card is for PUBLIC_BASE_URL', () => {
    const card = loadRegisteredAgentCard('https://staging.sitelenz.online');
    expect(card.equals(file)).toBe(true);
  });

  it.each([
    'https://api.sitelenz.online',
    'http://staging.sitelenz.online',
    'https://staging.sitelenz.online:8443',
  ])('stops the boot on %s', async (origin) => {
    await expect(start(true, origin)).rejects.toThrow(
      `is for https://staging.sitelenz.online, but PUBLIC_BASE_URL is ${origin}`,
    );
  });

  it('is not applied with the flag off', async () => {
    const { app } = await start(false, 'https://api.sitelenz.online');
    await app.close();
  });
});

describe('Agent Card serving, Concordium off (production)', () => {
  const baseline = (name: string) =>
    readFileSync(
      join(root, 'docs/baseline/pre-p1', `well-known-agent-card.${name}`),
    );
  let server: Awaited<ReturnType<typeof start>>;
  beforeAll(async () => {
    server = await start(false, 'https://api.sitelenz.online');
  });
  afterAll(() => server.app.close());

  it('has no version 2 route', async () => {
    expect((await server.request({}, V2_PATH)).status).toBe(404);
  });

  it('is byte-identical to the baseline body, with the same headers', async () => {
    const res = await server.request({ accept: '*/*' });
    expect(res.body.equals(baseline('body'))).toBe(true);

    const expected = Object.fromEntries(
      baseline('headers.txt')
        .toString('utf8')
        .split(/\r?\n/)
        .filter((line) => /^(content-type|content-length):/i.test(line))
        .map((line) => line.toLowerCase().split(': ') as [string, string]),
    );
    expect(res.headers).toMatchObject(expected);
    expect(Object.keys(expected)).toHaveLength(2);
    expect(res.headers['cache-control']).toBeUndefined();
    expect(res.headers['content-encoding']).toBeUndefined();
  });
});

describe('the image and the server do not alter the card', () => {
  const read = (name: string) => readFileSync(join(root, name), 'utf8');

  it('Dockerfile copies agent-card/ into the production stage', () => {
    const production = read('Dockerfile').split(' AS production')[1];
    expect(production).toMatch(/^COPY agent-card \.\/agent-card\r?$/m);
    expect(read('.dockerignore')).not.toMatch(/agent-card|\*\.json/);
  });

  it('has no compression plugin', () => {
    const { dependencies } = JSON.parse(read('package.json')) as {
      dependencies: Record<string, string>;
    };
    expect(
      Object.keys(dependencies).filter((name) => /compress/i.test(name)),
    ).toEqual([]);
    expect(read('src/main.ts')).not.toMatch(/compress/i);
  });

  it('the staging proxy block does not encode', () => {
    expect(read('staging/Caddyfile')).not.toMatch(/^\s*encode\b/m);
  });
});
