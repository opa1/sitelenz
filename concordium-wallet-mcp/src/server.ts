import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatCcd, type Config, type ConfigResult } from './config.js';
import { Ledger, utcDay } from './ledger.js';
import { cachedPayeeCheck, checkPayee, type PayeeReport } from './payee.js';
import { Payer, Refusal, type X402Http } from './pay.js';
import type { RegistryCall } from './registry.js';
import { makeRedactor, safeMessage } from './redact.js';
import type { Fetcher } from './ssrf.js';

export const VERSION = '0.1.0';

export type ServerDeps = {
  configResult: ConfigResult;
  /** Everything that touches the outside world, replaceable in tests. */
  fetcher: Fetcher;
  http: (config: Config) => X402Http;
  registryCall: (config: Config) => RegistryCall;
  balance: (config: Config) => Promise<bigint | null>;
  now?: () => Date;
};

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent: Record<string, unknown>;
  isError?: boolean;
};

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const floor0 = (value: bigint) => (value < 0n ? 0n : value);

export function createServer(deps: ServerDeps): McpServer {
  const now = deps.now ?? (() => new Date());
  const configured = deps.configResult.ok ? deps.configResult.config : null;
  // Every byte that leaves through a tool passes through this.
  const redact = makeRedactor(configured?.key);

  const respond = (
    value: Record<string, unknown>,
    isError = false,
  ): ToolResult => {
    const text = redact(JSON.stringify(value, null, 2));
    return {
      content: [{ type: 'text', text }],
      structuredContent: JSON.parse(text) as Record<string, unknown>,
      ...(isError ? { isError: true } : {}),
    };
  };
  const failure = (error: unknown): ToolResult => {
    if (error instanceof Refusal) {
      return respond(
        {
          refused: true,
          code: error.code,
          reason: error.message,
          paymentMayHaveBeenSent: error.paymentMayHaveBeenSent,
        },
        true,
      );
    }
    return respond({ error: safeMessage(error, redact) }, true);
  };
  const needsConfig = (): ToolResult | null =>
    deps.configResult.ok
      ? null
      : respond(
          {
            error: 'The extension settings are not valid',
            problems: deps.configResult.errors,
            fix: 'Open the extension settings in Claude Desktop and correct them.',
          },
          true,
        );

  // Built once, on first use.
  let ledger: Ledger | undefined;
  let payer: Payer | undefined;
  let payeeCheck: ((address: string) => Promise<PayeeReport>) | undefined;
  const parts = () => {
    const config = configured as Config;
    ledger ??= new Ledger(config.dataDir, config.network, now);
    const call = deps.registryCall(config);
    payeeCheck ??= cachedPayeeCheck(call, config.network);
    payer ??= new Payer({
      config,
      ledger,
      fetcher: deps.fetcher,
      http: deps.http(config),
      checkPayee: payeeCheck,
    });
    return { config, ledger, call, payer };
  };

  const server = new McpServer({ name: 'ccd-pay', version: VERSION });

  server.registerTool(
    'wallet_status',
    {
      description:
        'Shows the wallet this extension spends from: network, public address, balance, the three spending caps, what has been spent today (UTC) and in total, and what is left. Never shows the key.',
      inputSchema: {},
    },
    async () => {
      const bad = needsConfig();
      if (bad) return bad;
      try {
        const { config, ledger } = parts();
        const spent = ledger.totals();
        const balance = await deps.balance(config);
        const leftToday = floor0(config.daily - spent.today);
        const leftTotal = floor0(config.total - spent.total);
        return respond({
          network: config.network,
          address: config.account,
          balanceCcd: balance === null ? null : formatCcd(balance),
          ...(balance === null
            ? {
                balanceNote:
                  'The balance could not be read from the node just now.',
              }
            : {}),
          caps: {
            perCallCcd: formatCcd(config.perCall),
            dailyCcd: formatCcd(config.daily),
            totalCcd: formatCcd(config.total),
          },
          spent: {
            todayCcd: formatCcd(spent.today),
            totalCcd: formatCcd(spent.total),
            utcDay: utcDay(now()),
            ledgerStarted: ledger.startedAt,
          },
          remaining: {
            todayCcd: formatCcd(leftToday),
            totalCcd: formatCcd(leftTotal),
            nextPaymentUpToCcd: formatCcd(
              min(config.perCall, min(leftToday, leftTotal)),
            ),
          },
          onlyPayVerifiedAgents: config.onlyVerified,
          note: 'Spent includes payments whose settlement is unconfirmed.',
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'check_payee',
    {
      description:
        'Asks the Concordium Agent Registry whether an account address belongs to a registered, Active agent with a valid badge whose payment wallet is that address. Returns the agent id, owner, wallet match, each badge check, and a plain-language verdict. Free; nothing is paid.',
      inputSchema: {
        address: z
          .string()
          .min(1)
          .describe('A Concordium account address (50 characters)'),
      },
    },
    async ({ address }) => {
      const bad = needsConfig();
      if (bad) return bad;
      try {
        const { config, call } = parts();
        const report = await checkPayee(address.trim(), config.network, call);
        return respond({ ...report });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'x402_fetch',
    {
      description:
        'Makes an HTTP request. If the server answers 402 Payment Required with an x402 offer in CCD, pays it from this wallet (after the payee check and the spending caps) and returns the paid response with the transaction hash and an explorer link. Any other answer is returned as it is, so free calls work. A 202 with a status token or job id is returned unchanged: poll it with another x402_fetch call.',
      inputSchema: {
        url: z.string().url().describe('The full URL to request'),
        method: z
          .enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])
          .optional()
          .describe('HTTP method (default GET)'),
        headers: z
          .record(z.string())
          .optional()
          .describe('Extra request headers'),
        body: z
          .union([z.string(), z.record(z.unknown())])
          .optional()
          .describe('Request body: text, or an object sent as JSON'),
      },
    },
    async (input) => {
      const bad = needsConfig();
      if (bad) return bad;
      try {
        const { payer } = parts();
        const result = await payer.fetch(input);
        return respond({ ...result });
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
}
