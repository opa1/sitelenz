import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppConfigService } from '../config';
import { ConcordiumModule } from './concordium.module';
import { ConcordiumClientAdapter } from './concordium-client.adapter';
import { FacilitatorAdapter } from './facilitator.adapter';
import {
  RegistryCallError,
  RegistryRateLimitedError,
  RegistryService,
} from './registry.service';

/**
 * The adapters are the only files that touch `@concordium/web-sdk` and
 * `@x402/concordium`, and Jest 30 (CJS) cannot load the ESM-only SDK
 * (ledger C34: "Unexpected token 'export'"). Tests therefore replace the two
 * adapter modules wholesale with factories, so the SDK is never required.
 * This spec proves that pattern works in this repo's Jest config.
 */
jest.mock('./concordium-client.adapter', () => ({
  ConcordiumClientAdapter: class ConcordiumClientAdapter {
    getBalanceMicroCcd = jest.fn().mockResolvedValue(5_000_000n);
  },
}));
jest.mock('./facilitator.adapter', () => ({
  FacilitatorAdapter: class FacilitatorAdapter {
    getFacilitatorClient = jest.fn();
  },
}));

const concordiumConfig = {
  enabled: true,
  network: 'ccd:4221332d34e1694168c2a0c0b3fd0f27',
  registryMcpUrl: 'https://registry.example.test/mcp',
  registryNetwork: 'testnet',
};
const fakeConfig = {
  concordiumEnabled: true,
  concordium: concordiumConfig,
};

@Global()
@Module({
  providers: [
    { provide: AppConfigService, useValue: fakeConfig },
    { provide: PrismaService, useValue: {} },
  ],
  exports: [AppConfigService, PrismaService],
})
class FakeConfigModule {}

describe('ConcordiumModule (adapters mocked)', () => {
  it('compiles and resolves every provider without loading the SDK', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [FakeConfigModule, ConcordiumModule],
    }).compile();

    const client = moduleRef.get(ConcordiumClientAdapter);
    expect(await client.getBalanceMicroCcd('any')).toBe(5_000_000n);
    expect(moduleRef.get(FacilitatorAdapter)).toBeDefined();
    expect(moduleRef.get(RegistryService)).toBeDefined();
  });
});

describe('RegistryService', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;
  let service: RegistryService;

  /** The request body and init of the i-th fetch call, typed. */
  const call = (i: number) => {
    const [url, init] = fetchMock.mock.calls[i] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as {
      method: string;
      params: { name: string; arguments: Record<string, unknown> };
    };
    return { url, init, body };
  };

  const rpcResult = (payload: unknown) => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    json: () =>
      Promise.resolve({
        jsonrpc: '2.0',
        id: 1,
        result: {
          isError: false,
          content: [{ type: 'text', text: JSON.stringify(payload) }],
        },
      }),
  });

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock;
    service = new RegistryService(fakeConfig as unknown as AppConfigService);
  });

  afterAll(() => {
    global.fetch = realFetch;
  });

  it('always sends the configured network, never the server default (mainnet)', async () => {
    fetchMock.mockResolvedValue(rpcResult({ active: true }));
    await service.isActive('7');

    const { url, init, body } = call(0);
    expect(url).toBe('https://registry.example.test/mcp');
    expect(body.method).toBe('tools/call');
    expect(body.params.name).toBe('is_active');
    expect(body.params.arguments).toEqual({
      token_id: '7',
      network: 'testnet',
    });
    expect((init.headers as Record<string, string>).accept).toContain(
      'application/json',
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('uses the argument names the live tools/list schema declares', async () => {
    fetchMock.mockResolvedValue(rpcResult({}));
    await service.checkBadge('3whdie');
    await service.checkAccountBadges('3whdie');
    expect(call(0).body.params.arguments).toEqual({
      id: '3whdie',
      network: 'testnet',
    });
    expect(call(1).body.params.arguments).toEqual({
      owner_account: '3whdie',
      network: 'testnet',
    });
  });

  it('parses the JSON text of the tool result', async () => {
    fetchMock.mockResolvedValue(rpcResult({ match: true, token_id: '7' }));
    await expect(service.verifyAgentCard('7')).resolves.toEqual({
      match: true,
      token_id: '7',
    });
  });

  it('surfaces a 429 with its Retry-After', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({ 'retry-after': '12' }),
    });
    const err: unknown = await service.agentOf('7').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RegistryRateLimitedError);
    expect((err as RegistryRateLimitedError).retryAfterSeconds).toBe(12);
  });

  it('turns a JSON-RPC error into a RegistryCallError', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: () =>
        Promise.resolve({ jsonrpc: '2.0', id: 1, error: { message: 'bad' } }),
    });
    await expect(service.agentOf('7')).rejects.toBeInstanceOf(
      RegistryCallError,
    );
  });

  it('propagates a network timeout so callers can fall back quickly', async () => {
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    await expect(service.agentOf('7', 50)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
  });
});
