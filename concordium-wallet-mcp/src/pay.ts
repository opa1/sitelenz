import type {
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
} from '@x402/core/types';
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
  | 'payment_uncertain';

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

/** Money promised to payments that have not finished, so two at once share the caps. */
export class Reservations {
  total = 0n;
}

export class Payer {
  private readonly reserved = new Reservations();
  constructor(private readonly deps: PayDeps) {}

  async fetch(input: FetchInput): Promise<FetchOutput> {
    const { config, fetcher } = this.deps;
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
    const request = (extra: Record<string, string> = {}) =>
      fetcher(url.toString(), {
        method,
        headers: { ...headers, ...extra },
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

    const first = await request();
    if (first.status !== 402) {
      return summarise(first, { paid: false });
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
      return summarise(
        first,
        {
          paid: false,
          note: 'The server answered 402 but not with an x402 payment offer, so nothing was paid.',
        },
        firstText,
      );
    }
    const option = pickOffer(required.accepts, config);
    const amount = BigInt(option.amount);

    // 1. Who is being paid.
    let payeeNote: string | undefined;
    if (config.onlyVerified) {
      const report = await this.deps.checkPayee(option.payTo);
      if (!report.verified) {
        throw new Refusal(
          'payee_not_verified',
          `Not paid: "only pay verified agents" is on and ${option.payTo} is not a verified agent. ${report.verdict}`,
        );
      }
    } else {
      payeeNote =
        'The payee was not checked ("only pay verified agents" is off).';
    }

    // 2. The caps, then reserve the amount while the payment is in flight.
    const spent = this.deps.ledger.totals();
    const refusal = checkCaps(
      amount,
      { perCall: config.perCall, daily: config.daily, total: config.total },
      spent,
      this.reserved.total,
    );
    if (refusal) throw new Refusal(refusal.code, refusal.message);
    this.reserved.total += amount;
    try {
      return await this.pay(request, required, option, amount, url, payeeNote);
    } finally {
      this.reserved.total -= amount;
    }
  }

  private async pay(
    request: (extra?: Record<string, string>) => Promise<Response>,
    required: PaymentRequired,
    option: PaymentRequirements,
    amount: bigint,
    url: URL,
    payeeNote: string | undefined,
  ): Promise<FetchOutput> {
    const { config, ledger, http } = this.deps;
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
      response = await request(paymentHeaders);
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
