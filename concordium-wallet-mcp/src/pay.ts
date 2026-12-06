import type {
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
} from '@x402/core/types';
import { ApprovalStore, APPROVAL_TTL_MS, sha256 } from './approval.js';
import { checkCaps } from './caps.js';
import { CCD_ASSET, formatCcd, type Config } from './config.js';
import type { Ledger } from './ledger.js';
import type { PayeeReport } from './payee.js';
import { assertPublicUrl, BlockedAddressError, type Fetcher } from './ssrf.js';

export type RefusalCode =
  | 'invalid_request'
  | 'blocked_address'
  | 'no_ccd_option'
  | 'bad_offer'
  | 'payee_not_verified'
  | 'per_call_cap'
  | 'daily_cap'
  | 'total_cap'
  | 'ledger_unavailable'
  | 'signing_failed'
  | 'payment_uncertain'
  | 'approval_invalid'
  | 'approval_expired'
  | 'approval_used'
  | 'amount_mismatch'
  | 'offer_changed'
  | 'declined'
  | 'not_needed';

/** Something this tool declined to do, with a reason to show the user. */
export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
    /** True when a payment may have left the wallet. */
    readonly paymentMayHaveBeenSent = false,
  ) {
    super(message);
    this.name = 'Refusal';
  }
}

/** The parts of the x402 HTTP client this tool uses. */
export type X402Http = {
  getPaymentRequiredResponse(
    getHeader: (name: string) => string | null | undefined,
    body?: unknown,
  ): PaymentRequired;
  createPaymentPayload(
    paymentRequired: PaymentRequired,
  ): Promise<PaymentPayload>;
  encodePaymentSignatureHeader(payload: PaymentPayload): Record<string, string>;
  getPaymentSettleResponse(
    getHeader: (name: string) => string | null | undefined,
  ): { success: boolean; transaction?: string; errorReason?: string };
};

export type PayDeps = {
  config: Config;
  ledger: Ledger;
  fetcher: Fetcher;
  http: X402Http;
  checkPayee: (address: string) => Promise<PayeeReport>;
  now?: () => number;
};

export type FetchInput = {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
};

export type PaymentInfo =
  | { paid: false; note?: string }
  | {
      paid: true;
      /** True when the server confirmed it; false when the outcome is not yet known. */
      settled: boolean;
      txHash: string | null;
      explorerUrl: string | null;
      amountMicroCcd: string;
      amountCcd: string;
      payTo: string;
      network: string;
      note?: string;
    };

export type FetchOutput = {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: unknown;
  truncated: boolean;
  payment: PaymentInfo;
};

/** What x402_fetch returns for a 402 when payments need approval: nothing was paid. */
export type QuoteOutput = {
  quote: true;
  nothingHasBeenPaid: true;
  message: string;
  request: { method: string; url: string };
  payee: {
    address: string;
    /** null when the payee check is switched off. */
    verified: boolean | null;
    agentId: string | null;
    verdict: string;
  };
  network: string;
  amountCcd: string;
  amountMicroCcd: string;
  /** Only when the server's offer states it. */
  amountUsd: string | null;
  caps: {
    perCallCcd: string;
    dailyCcd: string;
    totalCcd: string;
    spentTodayCcd: string;
    spentTotalCcd: string;
    remainingTodayCcd: string;
    remainingTotalCcd: string;
    remainingTodayAfterThisCcd: string;
    remainingTotalAfterThisCcd: string;
  };
  approval: { code: string; expiresInSeconds: number; expiresAt: string };
  next: string;
};

/** Asked once, just before signing, if the client can ask the human. */
export type HumanConfirmation = {
  /** Resolves true only if the human said yes. Rejects or resolves false: nothing is paid. */
  ask: (details: { message: string }) => Promise<'yes' | 'no' | 'unavailable'>;
};

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'payment-signature',
  'x-payment',
]);
const SHOWN_HEADERS = [
  'content-type',
  'location',
  'retry-after',
  'www-authenticate',
];
const MAX_BODY_CHARS = 200_000;
const REQUEST_TIMEOUT_MS = 60_000;
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{50}$/;
const TX_HASH = /^[0-9a-f]{64}$/i;

/** A request, fully normalised, as it was quoted. */
type NormalisedRequest = {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: string | undefined;
};

/** Everything known after the request, the offer and the payee check. */
type Prepared =
  | { kind: 'response'; output: FetchOutput }
  | {
      kind: 'offer';
      request: NormalisedRequest;
      send: (extra?: Record<string, string>) => Promise<Response>;
      required: PaymentRequired;
      option: PaymentRequirements;
      amount: bigint;
      payee: PayeeReport | null;
    };

/** Money promised to payments that have not finished, so two at once share the caps. */
class Reservations {
  total = 0n;
}

export class Payer {
  private readonly reserved = new Reservations();
  private readonly approvals: ApprovalStore<NormalisedRequest>;

  constructor(private readonly deps: PayDeps) {
    this.approvals = new ApprovalStore(deps.now);
  }

  /**
   * The tool x402_fetch. A free answer is returned as it is. A 402 is, with
   * "Ask me before every payment" on, only quoted: nothing is paid and an
   * approval code is returned. With the setting off it is paid within the caps.
   */
  async fetch(input: FetchInput): Promise<FetchOutput | QuoteOutput> {
    const { config } = this.deps;
    const prepared = await this.prepare(input);
    if (prepared.kind === 'response') return prepared.output;

    if (!config.askBeforePay) {
      const release = this.reserve(prepared.amount);
      try {
        return await this.send(prepared);
      } finally {
        release();
      }
    }
    return this.quote(prepared);
  }

  /**
   * The tool x402_pay: pays a quote, only for the exact amount that the user
   * confirmed, only once, only within 120 seconds, and only if the server still
   * asks for the same thing.
   */
  async pay(
    approvalCode: string,
    confirmAmountCcd: string | number,
    human?: HumanConfirmation,
  ): Promise<FetchOutput> {
    const { config } = this.deps;
    if (!config.askBeforePay) {
      throw new Refusal(
        'not_needed',
        'Nothing to approve: "Ask me before every payment" is off, so x402_fetch pays directly within the caps.',
      );
    }
    const found = this.approvals.inspect(approvalCode.trim());
    if (!found.ok) {
      throw new Refusal(
        found.problem === 'expired'
          ? 'approval_expired'
          : found.problem === 'used'
            ? 'approval_used'
            : 'approval_invalid',
        found.problem === 'expired'
          ? 'The approval code has expired (codes last 120 seconds). Nothing was paid. Ask x402_fetch for a new quote and show it to the user again.'
          : found.problem === 'used'
            ? 'The approval code has already been used. Nothing was paid. Ask x402_fetch for a new quote if the user wants to pay again.'
            : 'The approval code is not known. Nothing was paid. Codes come only from an x402_fetch quote.',
      );
    }
    const quotedMicro = BigInt(found.binding.amountMicro);
    const confirmed = parseConfirmed(confirmAmountCcd);
    if (confirmed !== quotedMicro) {
      throw new Refusal(
        'amount_mismatch',
        `confirm_amount_ccd must be exactly the quoted amount, ${formatCcd(quotedMicro)} CCD. Nothing was paid.`,
      );
    }
    // From here the code is spent, whatever happens next.
    this.approvals.consume(approvalCode.trim());

    // Ask the server again: it must still want the same thing.
    const prepared = await this.prepare(found.payload, { caps: false });
    if (prepared.kind === 'response') return prepared.output;
    const { option } = prepared;
    const now = bindingOf(prepared);
    if (
      option.payTo !== found.binding.payTo ||
      option.amount !== found.binding.amountMicro ||
      now.network !== found.binding.network ||
      now.bodyHash !== found.binding.bodyHash
    ) {
      throw new Refusal(
        'offer_changed',
        "The server's offer changed since the quote (payee, amount or network). Nothing was paid. Ask x402_fetch for a new quote.",
      );
    }

    // Caps at this moment, with money in flight, and reserve the amount.
    const release = this.reserve(prepared.amount);
    try {
      if (human) {
        const answer = await human.ask({
          message: `Pay ${formatCcd(prepared.amount)} CCD to ${option.payTo}${
            prepared.payee?.verified
              ? ` (verified agent #${agentId(prepared.payee) ?? '?'})`
              : ''
          } for ${prepared.request.method} ${prepared.request.url.origin}${prepared.request.url.pathname}? Nothing is paid unless you accept.`,
        });
        if (answer === 'no') {
          throw new Refusal(
            'declined',
            'The payment was declined or the confirmation was not answered. Nothing was paid.',
          );
        }
      }
      return await this.send(prepared);
    } finally {
      release();
    }
  }

  // -- steps -------------------------------------------------------------

  /** The request, the offer and the payee check. With `caps`, the caps too. */
  private async prepare(
    input: FetchInput | NormalisedRequest,
    options: { caps: boolean } = { caps: true },
  ): Promise<Prepared> {
    const { config, fetcher } = this.deps;
    const request = isNormalised(input) ? input : normalise(input);
    const send = (extra: Record<string, string> = {}) =>
      fetcher(request.url.toString(), {
        method: request.method,
        headers: { ...request.headers, ...extra },
        ...(request.body !== undefined ? { body: request.body } : {}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

    const first = await send();
    if (first.status !== 402) {
      return {
        kind: 'response',
        output: await summarise(first, { paid: false }),
      };
    }

    // A 402: is it an x402 offer, and does it offer CCD on our network?
    const firstText = await first.text();
    let firstJson: unknown;
    try {
      firstJson = JSON.parse(firstText);
    } catch {
      firstJson = undefined;
    }
    let required: PaymentRequired;
    try {
      required = this.deps.http.getPaymentRequiredResponse(
        (name) => first.headers.get(name),
        firstJson,
      );
    } catch {
      return {
        kind: 'response',
        output: await summarise(
          first,
          {
            paid: false,
            note: 'The server answered 402 but not with an x402 payment offer, so nothing was paid.',
          },
          firstText,
        ),
      };
    }
    const option = pickOffer(required.accepts, config);
    const amount = BigInt(option.amount);

    // Who is being paid.
    let payee: PayeeReport | null = null;
    if (config.onlyVerified) {
      payee = await this.deps.checkPayee(option.payTo);
      if (!payee.verified) {
        throw new Refusal(
          'payee_not_verified',
          `Not paid: "only pay verified agents" is on and ${option.payTo} is not a verified agent. ${payee.verdict}`,
        );
      }
    }

    if (options.caps) {
      const refusal = checkCaps(
        amount,
        { perCall: config.perCall, daily: config.daily, total: config.total },
        this.deps.ledger.totals(),
        this.reserved.total,
      );
      if (refusal) throw new Refusal(refusal.code, refusal.message);
    }
    return { kind: 'offer', request, send, required, option, amount, payee };
  }

  /** Checks the caps now and reserves the amount. The returned function releases it. */
  private reserve(amount: bigint): () => void {
    const { config } = this.deps;
    const refusal = checkCaps(
      amount,
      { perCall: config.perCall, daily: config.daily, total: config.total },
      this.deps.ledger.totals(),
      this.reserved.total,
    );
    if (refusal) throw new Refusal(refusal.code, refusal.message);
    this.reserved.total += amount;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.reserved.total -= amount;
      }
    };
  }

  private quote(prepared: Extract<Prepared, { kind: 'offer' }>): QuoteOutput {
    const { config, ledger } = this.deps;
    const { option, amount, request, payee } = prepared;
    const spent = ledger.totals();
    const left = (cap: bigint, used: bigint) => (cap > used ? cap - used : 0n);
    const leftToday = left(config.daily, spent.today + this.reserved.total);
    const leftTotal = left(config.total, spent.total + this.reserved.total);
    const after = (value: bigint) => (value > amount ? value - amount : 0n);
    const { code, expiresAt } = this.approvals.issue(
      bindingOf(prepared),
      request,
    );
    const extra = option.extra ?? {};
    const usd = extra.amountUsd ?? extra.priceUsd;
    const target = `${request.method} ${request.url.origin}${request.url.pathname}`;
    return {
      quote: true,
      nothingHasBeenPaid: true,
      message: `Nothing has been paid. The server asks for ${formatCcd(amount)} CCD for ${target}. The user must approve this exact amount and payee before anything is paid.`,
      request: { method: request.method, url: request.url.toString() },
      payee: {
        address: option.payTo,
        verified: payee ? payee.verified : null,
        agentId: payee ? agentId(payee) : null,
        verdict: payee
          ? payee.verdict
          : 'The payee was not checked ("only pay verified agents" is off).',
      },
      network: config.network,
      amountCcd: formatCcd(amount),
      amountMicroCcd: option.amount,
      amountUsd:
        typeof usd === 'string' || typeof usd === 'number' ? String(usd) : null,
      caps: {
        perCallCcd: formatCcd(config.perCall),
        dailyCcd: formatCcd(config.daily),
        totalCcd: formatCcd(config.total),
        spentTodayCcd: formatCcd(spent.today),
        spentTotalCcd: formatCcd(spent.total),
        remainingTodayCcd: formatCcd(leftToday),
        remainingTotalCcd: formatCcd(leftTotal),
        remainingTodayAfterThisCcd: formatCcd(after(leftToday)),
        remainingTotalAfterThisCcd: formatCcd(after(leftTotal)),
      },
      approval: {
        code,
        expiresInSeconds: APPROVAL_TTL_MS / 1000,
        expiresAt: new Date(expiresAt).toISOString(),
      },
      next: `Show this quote to the user (amount, payee, payee check) and wait for them to approve it. Only if they do, call x402_pay with approval_code "${code}" and confirm_amount_ccd "${formatCcd(amount)}". Do not pay without the user's explicit approval.`,
    };
  }

  /** Signs, sends the paid request and records the spend. The amount is already reserved. */
  private async send(
    prepared: Extract<Prepared, { kind: 'offer' }>,
  ): Promise<FetchOutput> {
    const { config, ledger, http } = this.deps;
    const { option, amount, request, required, send } = prepared;
    const url = request.url;
    const payeeNote = config.onlyVerified
      ? undefined
      : 'The payee was not checked ("only pay verified agents" is off).';

    let paymentHeaders: Record<string, string>;
    try {
      // Only the one approved offer is handed to the signer.
      const payload = await http.createPaymentPayload({
        ...required,
        accepts: [option],
      });
      paymentHeaders = http.encodePaymentSignatureHeader(payload);
    } catch (error) {
      throw new Refusal(
        'signing_failed',
        `Not paid: the payment could not be signed (${(error as Error).message}). Nothing was sent.`,
      );
    }

    let response: Response;
    try {
      response = await send(paymentHeaders);
    } catch (error) {
      // The payment may have reached the server: count it, so caps hold.
      await this.record(ledger, option, url, null, 'unconfirmed');
      throw new Refusal(
        'payment_uncertain',
        `The payment was sent but no answer came back (${(error as Error).message}). It is counted against your caps as unconfirmed. Do not pay again before checking the result with the service.`,
        true,
      );
    }
    const text = await response.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }

    let settle: ReturnType<X402Http['getPaymentSettleResponse']> | undefined;
    try {
      settle = http.getPaymentSettleResponse((name) =>
        response.headers.get(name),
      );
    } catch {
      settle = undefined;
    }
    const info = (
      settled: boolean,
      txHash: string | null,
      note?: string,
    ): PaymentInfo => ({
      paid: true,
      settled,
      txHash,
      explorerUrl: txHash ? `${config.explorer}/transaction/${txHash}` : null,
      amountMicroCcd: option.amount,
      amountCcd: formatCcd(amount),
      payTo: option.payTo,
      network: config.network,
      ...(note ? { note } : {}),
    });

    if (settle?.success && settle.transaction) {
      await this.record(ledger, option, url, settle.transaction, 'settled');
      return summarise(
        response,
        info(true, settle.transaction, payeeNote),
        text,
      );
    }
    const bodyTx =
      json &&
      typeof json === 'object' &&
      typeof (json as Record<string, unknown>).txHash === 'string' &&
      TX_HASH.test((json as Record<string, string>).txHash!)
        ? (json as Record<string, string>).txHash!
        : null;
    if (response.status === 202 || response.ok) {
      // Paid, but the server has not confirmed the settlement: keep it on the
      // books so the caps cannot be passed by trying again.
      await this.record(ledger, option, url, bodyTx, 'unconfirmed');
      return summarise(
        response,
        info(
          false,
          bodyTx,
          'The payment was sent but its settlement is not confirmed yet. It counts against your caps. Do not pay again; use the status information in the response.',
        ),
        text,
      );
    }
    return summarise(
      response,
      {
        paid: false,
        note: `The server did not accept the payment (HTTP ${response.status}) and reported no settlement. Nothing is recorded as spent.`,
      },
      text,
    );
  }

  private async record(
    ledger: Ledger,
    option: PaymentRequirements,
    url: URL,
    txHash: string | null,
    status: 'settled' | 'unconfirmed',
  ): Promise<void> {
    try {
      await ledger.record({
        txHash,
        amountMicro: option.amount,
        payTo: option.payTo,
        url: `${url.origin}${url.pathname}`,
        status,
      });
    } catch (error) {
      throw new Refusal(
        'ledger_unavailable',
        `The payment went through but the spending ledger could not be written (${(error as Error).message}). Fix this before paying again.`,
        true,
      );
    }
  }
}

function agentId(report: PayeeReport): string | null {
  const good = report.agents.find((a) => a.walletMatches && a.badgeValid);
  return good?.agentId ?? report.agents[0]?.agentId ?? null;
}

function bindingOf(prepared: Extract<Prepared, { kind: 'offer' }>) {
  return {
    method: prepared.request.method,
    url: prepared.request.url.toString(),
    bodyHash: sha256(prepared.request.body ?? ''),
    payTo: prepared.option.payTo,
    amountMicro: prepared.option.amount,
    network: prepared.option.network,
  };
}

/** "0.788" or 0.788, exactly, in micro-CCD; anything else is -1 (never equal). */
function parseConfirmed(value: string | number): bigint {
  const text = typeof value === 'number' ? String(value) : value.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(text)) return -1n;
  const [whole = '0', fraction = ''] = text.split('.');
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
}

function isNormalised(
  input: FetchInput | NormalisedRequest,
): input is NormalisedRequest {
  return input.url instanceof URL;
}

function normalise(input: FetchInput): NormalisedRequest {
  const method = (input.method ?? 'GET').toUpperCase();
  if (!METHODS.includes(method)) {
    throw new Refusal('invalid_request', `Method ${method} is not allowed`);
  }
  let url: URL;
  try {
    url = assertPublicUrl(input.url);
  } catch (error) {
    throw new Refusal(
      error instanceof BlockedAddressError
        ? 'blocked_address'
        : 'invalid_request',
      (error as Error).message,
    );
  }
  const headers = cleanHeaders(input.headers);
  let body: string | undefined;
  if (input.body !== undefined) {
    if (method === 'GET' || method === 'HEAD') {
      throw new Refusal('invalid_request', `A ${method} request has no body`);
    }
    if (typeof input.body === 'string') body = input.body;
    else {
      body = JSON.stringify(input.body);
      if (
        !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')
      ) {
        headers['content-type'] = 'application/json';
      }
    }
  }
  return { method, url, headers, body };
}

/** The one CCD offer on the configured network, checked, or a refusal. */
export function pickOffer(
  accepts: PaymentRequirements[] | undefined,
  config: Config,
): PaymentRequirements {
  const offers = Array.isArray(accepts) ? accepts : [];
  const option = offers.find(
    (o) =>
      o.network === config.networkId &&
      o.scheme === 'exact' &&
      o.asset === CCD_ASSET,
  );
  if (!option) {
    const seen =
      offers.map((o) => `${o.network}/${o.asset}`).join(', ') || 'none';
    throw new Refusal(
      'no_ccd_option',
      `Not paid: the server does not offer CCD on ${config.network} (it offered: ${seen}). Only CCD on the configured network is ever paid.`,
    );
  }
  if (!/^\d+$/.test(option.amount) || BigInt(option.amount) <= 0n) {
    throw new Refusal('bad_offer', 'Not paid: the offer has no valid amount.');
  }
  if (!BASE58_ADDRESS.test(option.payTo)) {
    throw new Refusal(
      'bad_offer',
      'Not paid: the offer has no valid payee address.',
    );
  }
  return option;
}

function cleanHeaders(headers: Record<string, string> | undefined) {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) {
      throw new Refusal(
        'invalid_request',
        `The header "${name}" cannot be set`,
      );
    }
    if (!/^[A-Za-z0-9-]+$/.test(name) || /[\r\n]/.test(value)) {
      throw new Refusal('invalid_request', `The header "${name}" is not valid`);
    }
    out[name] = value;
  }
  return out;
}

async function summarise(
  response: Response,
  payment: PaymentInfo,
  alreadyRead?: string,
): Promise<FetchOutput> {
  const raw = alreadyRead ?? (await response.text());
  const truncated = raw.length > MAX_BODY_CHARS;
  const text = truncated ? raw.slice(0, MAX_BODY_CHARS) : raw;
  let body: unknown = text;
  const type = response.headers.get('content-type') ?? '';
  if (!truncated && (/json/i.test(type) || /^\s*[{[]/.test(text))) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  const headers: Record<string, string> = {};
  for (const name of SHOWN_HEADERS) {
    const value = response.headers.get(name);
    if (value) headers[name] = value;
  }
  return {
    status: response.status,
    ok: response.ok,
    headers,
    body,
    truncated,
    payment,
  };
}
