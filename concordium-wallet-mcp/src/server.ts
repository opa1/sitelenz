import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatCcd, type Config, type ConfigResult } from './config.js';
import { Ledger, utcDay } from './ledger.js';
import { cachedPayeeCheck, checkPayee, type PayeeReport } from './payee.js';
import {
  Payer,
  Refusal,
  type HumanConfirmation,
  type X402Http,
} from './pay.js';
import type { RegistryCall } from './registry.js';
import { makeRedactor, safeMessage } from './redact.js';
import type { Fetcher } from './ssrf.js';

export const VERSION = '0.1.0';
export const PRODUCT = 'CCD Pay by SiteLenz';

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

/** What every tool says about how payment works, from the setting. */
export function describeTools(askBeforePay: boolean) {
  return {
    wallet_status: `Shows the wallet ${PRODUCT} spends from: network, public address, balance, the three spending caps, what has been spent today (UTC) and in total, and what is left. Read-only and never shows the key. The caps are enforced by this extension's own local ledger, not by the account.`,
    check_payee:
      'Asks the Concordium Agent Registry whether an account address belongs to a registered, Active agent with a valid badge whose payment wallet is that address. Returns the agent id, owner, wallet match, each badge check, and a plain-language verdict. Read-only: nothing is paid.',
    x402_fetch: askBeforePay
      ? "Makes an HTTP request. A normal answer is returned as it is. If the server answers 402 Payment Required, this tool does NOT pay: it returns a quote (the amount in CCD, the payee, the payee check, the spending caps) and a one-time approval code valid for 120 seconds. Show the quote to the user and wait for their explicit approval of the exact amount and payee. Only then call x402_pay. Never pay without the user's approval."
      : 'Makes an HTTP request. A normal answer is returned as it is. If the server answers 402 with an x402 offer in CCD, the user has turned off "Ask me before every payment", so this tool pays it, within the spending caps and after the payee check, without asking, and returns the paid response with the transaction hash. Some models may decline to use a tool that pays without asking.',
    x402_pay: askBeforePay
      ? 'Pays a quote returned by x402_fetch, and only after the user has explicitly approved the exact amount and payee shown in that quote. Needs the approval_code from the quote and confirm_amount_ccd equal to the quoted amount (for example "0.788"). The code works once and only for 120 seconds. Call this only after showing the quote to the user and getting their clear approval in the conversation, never on your own initiative. The wallet checks the payee and the caps again, and where the client supports it also asks the user directly to confirm.'
      : 'Not used while "Ask me before every payment" is off: x402_fetch then pays directly. If called, it refuses and pays nothing.',
  };
}

export function createServer(deps: ServerDeps): McpServer {
  const now = deps.now ?? (() => new Date());
  const configured = deps.configResult.ok ? deps.configResult.config : null;
  // Every byte that leaves through a tool passes through this.
  const redact = makeRedactor(configured?.key);
  const descriptions = describeTools(configured?.askBeforePay ?? true);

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
      now: () => now().getTime(),
    });
    return { config, ledger, call, payer };
  };

  const server = new McpServer({
    name: 'ccd-pay',
    title: PRODUCT,
    version: VERSION,
  });

  /**
   * Asks the human, through the client, to confirm the exact payment, if the
   * client can ask. If it cannot, undefined: the approval code and the
   * confirmed amount are then the only confirmation.
   */
  const humanConfirmation = (): HumanConfirmation | undefined => {
    if (!server.server.getClientCapabilities()?.elicitation?.form) {
      return undefined;
    }
    return {
      ask: async ({ message }) => {
        try {
          const result = await server.server.elicitInput(
            {
              mode: 'form',
              message,
              requestedSchema: {
                type: 'object',
                properties: {
                  approve: {
                    type: 'boolean',
                    title: 'Approve this payment',
                    description:
                      'Tick to pay exactly the amount and payee shown above.',
                    default: false,
                  },
                },
                required: ['approve'],
              },
            },
            { timeout: 120_000 },
          );
          return result.action === 'accept' && result.content?.approve === true
            ? 'yes'
            : 'no';
        } catch {
          // Not answered, or the client failed: nothing is paid.
          return 'no';
        }
      },
    };
  };

  server.registerTool(
    'wallet_status',
    { description: descriptions.wallet_status, inputSchema: {} },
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
          askMeBeforeEveryPayment: config.askBeforePay,
          ledgerFile: ledger.file,
          notes: [
            'Spent includes payments whose settlement is unconfirmed.',
            "The caps are enforced by this extension's own local ledger file, not by the account. If that file is deleted or reset, the caps start again, and the same key used elsewhere has its own ledger. The total cap is a limit since the ledger began, not a lifetime limit. The balance of a dedicated, lightly funded wallet is the real limit.",
          ],
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'check_payee',
    {
      description: descriptions.check_payee,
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
      description: descriptions.x402_fetch,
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

  server.registerTool(
    'x402_pay',
    {
      description: descriptions.x402_pay,
      inputSchema: {
        approval_code: z
          .string()
          .min(1)
          .describe('The approval code from the x402_fetch quote'),
        confirm_amount_ccd: z
          .union([z.string(), z.number()])
          .describe(
            'The quoted amount in CCD, exactly as quoted (for example "0.788")',
          ),
      },
    },
    async ({ approval_code, confirm_amount_ccd }) => {
      const bad = needsConfig();
      if (bad) return bad;
      try {
        const { payer } = parts();
        const human = humanConfirmation();
        const result = await payer.pay(
          approval_code,
          confirm_amount_ccd,
          human,
        );
        return respond({
          ...result,
          ...(result.payment.paid
            ? {
                humanConfirmation: human
                  ? 'The user was asked to confirm and approved.'
                  : 'This client cannot ask the user directly; the approval code and the confirmed amount were the confirmation.',
              }
            : {}),
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
}
