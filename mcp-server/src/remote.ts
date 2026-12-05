import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { decodePaymentResponseHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import type { PaymentPayload } from '@x402/core/types';
import { z } from 'zod';
import { ENDPOINTS } from './endpoints.js';
import { checkIdentity, registryMcpCall } from './registry.js';
import { verifyReport } from './verify.js';

const API = 'https://staging.sitelenz.online';
const REGISTRY = 'https://agent-registry-mcp.concordium.com/mcp';
const CCD_TESTNET = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
const offer = z.object({
  network: z.literal(CCD_TESTNET),
  scheme: z.literal('exact'),
  asset: z.literal('CCD'),
  amount: z.string().regex(/^\d+$/),
  payTo: z.string().min(1),
  maxTimeoutSeconds: z.number().int().positive(),
  extra: z.record(z.unknown()),
}).passthrough();
const signedPayment = z.object({
  x402Version: z.literal(2),
  accepted: offer,
  payload: z.record(z.unknown()),
}).passthrough();

function output(value: unknown) {
  const body = z.record(z.unknown()).parse(value);
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(body) }],
    structuredContent: body,
  };
}

export function createRemoteServer(fetcher: typeof fetch = fetch) {
  const server = new McpServer({ name: 'sitelenz-staging', version: '1.0.0' });
  const registryCall = (name: string, args: Record<string, unknown>) =>
    registryMcpCall({ registryUrl: REGISTRY }, name, args);

  async function request(path: string, init: RequestInit = {}) {
    const response = await fetcher(API + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(40_000),
      headers: { accept: 'application/json', ...init.headers },
    });
    return response;
  }

  async function apiOutput(response: Response) {
    if (!response.ok) {
      return { ...output({ message: `SiteLenz API returned HTTP ${response.status}.` }), isError: true };
    }
    return output(await response.json());
  }

  const jobInput = {
    endpoint: z.enum(ENDPOINTS),
    analyzeJobId: z.string().regex(/^sl_aj_[A-Za-z0-9]+$/).max(80),
  };
  server.registerTool('list_endpoints', { description: 'List analysis types and advertised prices.' },
    async () => apiOutput(await request('/v1/analyze')));
  server.registerTool('get_job', { description: 'Check an analysis job for free.', inputSchema: jobInput },
    async ({ endpoint, analyzeJobId }) => apiOutput(await request(`/v1/analyze/${endpoint}/${analyzeJobId}`)));
  server.registerTool('get_result', { description: 'Read a completed report and proof for free.', inputSchema: jobInput },
    async ({ endpoint, analyzeJobId }) => apiOutput(await request(`/v1/analyze/${endpoint}/${analyzeJobId}/result`)));
  server.registerTool('get_payment_status', {
    description: 'Check a pending Concordium payment for free. Use the status token from the original submission to retrieve the job ID. Do not submit a new payment while this is pending.',
    inputSchema: {
      txHash: z.string().regex(/^[a-f0-9]{64}$/i),
      statusToken: z.string().regex(/^[!-~]+$/).max(512).optional(),
    },
  }, async ({ txHash, statusToken }) => apiOutput(await request(
    `/v1/payments/concordium/${txHash}${statusToken ? '/job' : ''}`,
    { headers: statusToken ? { 'X-Status-Token': statusToken } : {} },
  )));
  server.registerTool('verify_report', {
    description: 'Verify a report against its Concordium testnet anchor, for free. Give the job id (analyzeJobId) or the full report. If the anchor is not final yet this waits up to 20 seconds, then returns status "pending" with the transaction hash; a pending anchor is never reported as invalid.',
    inputSchema: {
      analyzeJobId: jobInput.analyzeJobId.optional(),
      report: z.record(z.unknown()).optional(),
    },
  }, async (input) => {
    try {
      return output(await verifyReport(input, async (path, init) => {
        const response = await request(path, init);
        return { status: response.status, body: await response.json().catch(() => null) };
      }));
    } catch (error) {
      return { ...output({ message: error instanceof Error ? error.message : 'Verification failed.' }), isError: true };
    }
  });
  server.registerTool('sitelenz_identity', {
    description: 'Read SiteLenz’s verified Concordium testnet registry entry.',
  }, async () => output(await checkIdentity(registryCall)));

  for (const endpoint of ENDPOINTS) {
    server.registerTool(`analyze_${endpoint.replaceAll('-', '_')}`, {
      description: `Request a ${endpoint} analysis. An unsigned call returns the Concordium testnet payment offer. An x402-capable client may retry with a signed payment. Use get_job and get_result after acceptance.`,
      inputSchema: { url: z.string().url().max(2048).refine((value) => /^https:\/\//i.test(value), 'Use an HTTPS URL') },
    }, async ({ url }, extra) => {
      const payment = extra._meta?.['x402/payment'];
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (payment !== undefined) {
        const parsed = signedPayment.safeParse(payment);
        if (!parsed.success) {
          return { ...output({ message: 'Expected an x402 v2 payment for CCD on Concordium testnet.' }), isError: true };
        }
        headers['PAYMENT-SIGNATURE'] = encodePaymentSignatureHeader(parsed.data as PaymentPayload);
        if (headers['PAYMENT-SIGNATURE'].length > 8192) {
          return { ...output({ message: 'Signed payment is too large.' }), isError: true };
        }
      }

      let response: Response;
      try {
        response = await request(`/v1/analyze/${endpoint}`, {
          method: 'POST', headers, body: JSON.stringify({ url }),
        });
      } catch {
        return { ...output({
          message: payment === undefined
            ? 'SiteLenz could not retrieve a payment offer.'
            : 'Payment outcome is unknown. Check the original transaction status before paying again.',
        }), isError: true };
      }
      if (response.status === 402) {
        const challenge = z.object({
          x402Version: z.literal(2),
          accepts: z.array(z.unknown()),
        }).passthrough().parse(await response.json());
        const accepts = challenge.accepts.flatMap((entry) => {
          const match = offer.safeParse(entry);
          return match.success ? [match.data] : [];
        });
        if (!accepts.length) {
          return { ...output({ message: 'SiteLenz did not offer CCD on Concordium testnet.' }), isError: true };
        }
        return { ...output({ ...challenge, accepts }), isError: true };
      }

      const result = await apiOutput(response);
      const receipt = response.headers.get('PAYMENT-RESPONSE');
      if (!receipt) return result;
      try {
        return { ...result, _meta: { 'x402/payment-response': decodePaymentResponseHeader(receipt) } };
      } catch {
        return result;
      }
    });
  }
  return server;
}
