import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  type Config,
  type RegistryCall,
  checkIdentity,
  authorizeAndExecute,
  createPaidFetch,
  ensureOffer,
  registryMcpCall,
  textForError,
} from './core.js';

import { ENDPOINTS, type Endpoint } from './endpoints.js';

type ServerDependencies = {
  fetcher?: typeof fetch;
  registryCall?: RegistryCall;
};

const asObject = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};

function content(value: unknown, key: string) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(value, null, 2).split(key).join('[redacted]'),
      },
    ],
  };
}

function failure(error: unknown, key: string) {
  return {
    content: [{ type: 'text' as const, text: textForError(error, key) }],
    isError: true,
  };
}

export function createServer(
  config: Config,
  dependencies: ServerDependencies = {},
) {
  const fetcher = dependencies.fetcher ?? fetch;
  const registryCall =
    dependencies.registryCall ??
    ((name, args) => registryMcpCall(config, name, args));
  const server = new McpServer({ name: 'sitelenz', version: '1.0.0' });
  const sessionSpend = { value: 0n };

  async function request(path: string, init?: RequestInit) {
    const response = await fetcher(`${config.apiUrl}${path}`, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(45_000),
      headers: { accept: 'application/json', ...(init?.headers ?? {}) },
    });
    const raw = await response.text();
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    if (!response.ok && response.status !== 202) {
      const details = asObject(body);
      const error = asObject(details.error);
      throw new Error(
        typeof error.message === 'string'
          ? error.message
          : `SiteLenz API returned HTTP ${response.status}`,
      );
    }
    return { response, body };
  }

  async function waitForResult(endpoint: Endpoint, jobId: string) {
    const deadline = Date.now() + config.maxWaitMs;
    while (Date.now() < deadline) {
      const { body: jobRaw } = await request(
        `/v1/analyze/${endpoint}/${encodeURIComponent(jobId)}`,
      );
      const job = asObject(jobRaw);
      if (job.status === 'failed')
        throw new Error(
          `Analysis failed: ${String(job.errorMessage ?? 'no error detail returned')}`,
        );
      if (job.status === 'completed') {
        const resultResponse = await request(
          `/v1/analyze/${endpoint}/${encodeURIComponent(jobId)}/result`,
        );
        if (resultResponse.response.status !== 202) return resultResponse.body;
      }
      await new Promise((resolve) => setTimeout(resolve, config.pollMs));
    }
    throw new Error(
      `Analysis did not complete within ${config.maxWaitMs / 1000} seconds; use get_job and get_result with job id ${jobId}`,
    );
  }

  async function paid(endpoint: Endpoint, url: string, webhookUrl?: string) {
    const apiPath = `/v1/analyze/${endpoint}`;
    const body = JSON.stringify({ url, ...(webhookUrl ? { webhookUrl } : {}) });
    // First request is deliberately unpaid. It allows the tool to inspect the
    // exact staging offer and verify the registered recipient before signing.
    const preflight = await fetcher(`${config.apiUrl}${apiPath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body,
      signal: AbortSignal.timeout(45_000),
    });
    if (preflight.status !== 402) {
      const text = await preflight.text();
      throw new Error(
        `Expected a 402 payment offer, received HTTP ${preflight.status}: ${text.slice(0, 300)}`,
      );
    }
    const paymentRequired = asObject(await preflight.json());
    const offers = Array.isArray(paymentRequired.accepts)
      ? (paymentRequired.accepts as import('@x402/core/types').PaymentRequirements[])
      : [];
    return authorizeAndExecute(
      offers,
      config,
      registryCall,
      async (offer, identity) => {
        const paidFetch = createPaidFetch(config, offer, sessionSpend);
        // The payment-enabled wrapper must be used for the request that receives
        // the second 402. It is run explicitly here, after all local checks pass.
        const paidResponse = await paidFetch(`${config.apiUrl}${apiPath}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body,
          signal: AbortSignal.timeout(120_000),
        });
        const raw = await paidResponse.text();
        let queued: unknown;
        try {
          queued = JSON.parse(raw);
        } catch {
          throw new Error(
            `SiteLenz returned an unreadable response (${paidResponse.status})`,
          );
        }
        if (paidResponse.status === 202) {
          const pending = asObject(queued);
          const jobUrl =
            typeof pending.jobStatusUrl === 'string'
              ? pending.jobStatusUrl
              : undefined;
          const token =
            typeof pending.statusToken === 'string'
              ? pending.statusToken
              : undefined;
          if (jobUrl && token) {
            const deadline = Date.now() + config.maxWaitMs;
            while (Date.now() < deadline) {
              const poll = await fetcher(`${config.apiUrl}${jobUrl}`, {
                headers: {
                  'X-Status-Token': token,
                  accept: 'application/json',
                },
                signal: AbortSignal.timeout(30_000),
              });
              const state = asObject(await poll.json());
              if (state.status === 'failed')
                throw new Error(
                  `Payment confirmed but analysis failed: ${String(state.failureReason ?? 'unknown failure')}`,
                );
              if (
                state.status === 'completed' &&
                typeof state.analyzeJobId === 'string'
              ) {
                const result = await waitForResult(
                  endpoint,
                  state.analyzeJobId,
                );
                return enrichResult(result, identity);
              }
              await new Promise((resolve) =>
                setTimeout(resolve, config.pollMs),
              );
            }
          }
          throw new Error(
            'Payment is pending; do not pay again. The API returned a status URL for recovery.',
          );
        }
        if (!paidResponse.ok)
          throw new Error(
            `Paid request returned HTTP ${paidResponse.status}: ${raw.slice(0, 300)}`,
          );
        const job = asObject(queued);
        if (typeof job.analyzeJobId !== 'string')
          throw new Error('Paid request did not return an analyzeJobId');
        const result = await waitForResult(endpoint, job.analyzeJobId);
        return enrichResult(result, identity);
      },
    );
  }

  function enrichResult(
    result: unknown,
    identity: Awaited<ReturnType<typeof checkIdentity>>,
  ) {
    const report = asObject(result);
    const payer = asObject(report.payerIdentity);
    return {
      result: report,
      proof: report.proof ?? null,
      payerIdentityProviderLine:
        typeof payer.statement === 'string'
          ? payer.statement
          : 'Payer identity provider: unavailable in this result',
      agentIdentity: {
        tokenId: identity.tokenId,
        badgeValid: identity.badgeValid,
        agentWallet: identity.agentWallet,
      },
    };
  }

  server.registerTool(
    'list_endpoints',
    {
      description:
        'List SiteLenz analysis endpoints, prices, and result paths. This call is free.',
      inputSchema: {},
    },
    async () => {
      try {
        return content((await request('/v1/analyze')).body, config.key);
      } catch (error) {
        return failure(error, config.key);
      }
    },
  );

  server.registerTool(
    'get_job',
    {
      description: 'Get the status and progress of an analysis job. Free.',
      inputSchema: {
        endpoint: z.enum(ENDPOINTS),
        analyzeJobId: z.string().min(1),
      },
    },
    async ({
      endpoint,
      analyzeJobId,
    }: {
      endpoint: Endpoint;
      analyzeJobId: string;
    }) => {
      try {
        return content(
          (
            await request(
              `/v1/analyze/${endpoint}/${encodeURIComponent(analyzeJobId)}`,
            )
          ).body,
          config.key,
        );
      } catch (error) {
        return failure(error, config.key);
      }
    },
  );

  server.registerTool(
    'get_result',
    {
      description: 'Get the completed analysis report and proof block. Free.',
      inputSchema: {
        endpoint: z.enum(ENDPOINTS),
        analyzeJobId: z.string().min(1),
      },
    },
    async ({
      endpoint,
      analyzeJobId,
    }: {
      endpoint: Endpoint;
      analyzeJobId: string;
    }) => {
      try {
        return content(
          (
            await request(
              `/v1/analyze/${endpoint}/${encodeURIComponent(analyzeJobId)}/result`,
            )
          ).body,
          config.key,
        );
      } catch (error) {
        return failure(error, config.key);
      }
    },
  );

  server.registerTool(
    'verify_report',
    {
      description:
        'Verify a report and its proof block against the Concordium testnet anchor. Free.',
      inputSchema: { report: z.record(z.unknown()) },
    },
    async ({ report }: { report: Record<string, unknown> }) => {
      try {
        const { body } = await request('/v1/proofs/verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(report),
        });
        return content(body, config.key);
      } catch (error) {
        return failure(error, config.key);
      }
    },
  );

  server.registerTool(
    'sitelenz_identity',
    {
      description:
        'Read SiteLenz token 1597 from the Concordium testnet Agent Registry, including owner, wallet, and badge status. Free.',
      inputSchema: {},
    },
    async () => {
      try {
        return content(await checkIdentity(registryCall), config.key);
      } catch (error) {
        return failure(error, config.key);
      }
    },
  );

  for (const endpoint of ENDPOINTS) {
    server.registerTool(
      `analyze_${endpoint.replaceAll('-', '_')}`,
      {
        description: `Pay for a SiteLenz ${endpoint} analysis on Concordium testnet, wait for completion, and return the report and proof. The registered agent badge and payTo are verified before signing.`,
        inputSchema: {
          url: z.string().url().describe('HTTPS website URL to analyze'),
          webhookUrl: z
            .string()
            .url()
            .optional()
            .describe('Optional HTTPS webhook URL for job completion'),
        },
      },
      async ({ url, webhookUrl }: { url: string; webhookUrl?: string }) => {
        try {
          return content(await paid(endpoint, url, webhookUrl), config.key);
        } catch (error) {
          return failure(error, config.key);
        }
      },
    );
  }
  return server;
}
