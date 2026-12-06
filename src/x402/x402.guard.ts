import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { x402ResourceServer, ResourceConfig } from '@x402/core/server';
import type {
  Network,
  PaymentPayload,
  PaymentRequirements,
} from '@x402/core/types';
import { ConcordiumPaymentStore } from '../concordium/concordium-payment.store';
import {
  PayerIdentityService,
  UNKNOWN_IDENTITY_PROVIDER,
} from '../concordium/payer-identity.service';
import { runWithSubmissionListener } from '../concordium/submission-context';
import { createStatusToken } from '../concordium/status-token';
import { ConcordiumPaymentPendingException } from './exceptions/concordium-payment-pending.exception';
import { concordiumQuote } from './atomic-amount';
import { createValidationPipe } from '../common/pipes/validation-pipe';
import { CreateAnalyzeJobDto } from '../analyze/dto/create-analyze-job.dto';
import { setPaymentRecord } from './payment-record';
import {
  decodePaymentSignatureHeader,
  encodePaymentResponseHeader,
} from '@x402/core/http';
import { AppConfigService } from '../config';
import { UrlValidatorService } from '../common/utils/url-validator.service';
import { InvalidUrlException } from '../common/exceptions/invalid-url.exception';
import { buildBazaarDiscoveryExtension } from './bazaar-discovery';
import {
  getValidatedNormalizedUrl,
  setValidatedNormalizedUrl,
} from './validated-url';
import {
  ALGORAND_MAINNET_NETWORK,
  ALGORAND_TESTNET_NETWORK,
  X402_GLOBAL_CHALLENGE_TAG,
  X402_MAX_TIMEOUT_SECONDS,
  X402_PAYMENT_HEADER,
  X402_RESOURCE_SERVER,
} from './x402.constants';
import { ANALYZE_ENDPOINT_KEY } from './analyze-price.decorator';
import { X402PaymentRequiredException } from './exceptions/x402-payment-required.exception';

/**
 * Guards every /v1/analyze/* endpoint. Each route declares its endpoint name
 * via @SetAnalyzePrice, which this guard reads to resolve the per-endpoint
 * price. The order is fixed:
 *
 * 1. No payment header (including bodyless crawler / x402 Doctor probes): the
 *    402 challenge, before any application-level validation.
 * 2. Verify the payment.
 * 3. Validate the route (only POST creates a job; the GET probes answer 404)
 *    and the body (URL protocol + DNS + SSRF, then the same DTO rules the
 *    route applies).
 * 4. Settle, then the handler creates the job.
 *
 * A request that would be refused is therefore never charged.
 */
@Injectable()
export class X402Guard implements CanActivate {
  private readonly logger = new Logger(X402Guard.name);
  private readonly bodyValidation = createValidationPipe();

  constructor(
    @Inject(X402_RESOURCE_SERVER)
    private readonly resourceServer: x402ResourceServer,
    private readonly appConfigService: AppConfigService,
    private readonly reflector: Reflector,
    private readonly urlValidator: UrlValidatorService,
    // Provided only when CONCORDIUM_ENABLED=true.
    @Optional() private readonly concordiumPayments?: ConcordiumPaymentStore,
    @Optional() private readonly payerIdentity?: PayerIdentityService,
  ) {
    // Fail the boot, not a paid request, if the store was not injected.
    if (appConfigService.concordiumEnabled && !concordiumPayments) {
      throw new Error(
        'CONCORDIUM_ENABLED=true but the Concordium payment store is not injected into X402Guard',
      );
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();

    const analyzeEndpoint = this.reflector.getAllAndOverride<
      string | undefined
    >(ANALYZE_ENDPOINT_KEY, [context.getHandler(), context.getClass()]);
    if (!analyzeEndpoint) {
      throw new InternalServerErrorException(
        'X402Guard applied to a route with no @SetAnalyzePrice endpoint',
      );
    }
    const priceUsd = this.appConfigService.analyzePrices[analyzeEndpoint];
    if (priceUsd === undefined) {
      throw new InternalServerErrorException(
        `No configured price for analyze endpoint "${analyzeEndpoint}"`,
      );
    }

    const network =
      this.appConfigService.network === 'mainnet'
        ? ALGORAND_MAINNET_NETWORK
        : ALGORAND_TESTNET_NETWORK;
    const networkConfig = this.appConfigService.activeNetworkConfig;

    const resourceConfig: ResourceConfig = {
      scheme: 'exact',
      payTo: networkConfig.payToAddress,
      network,
      price: `$${priceUsd}`,
      maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
      // `x402-global-challenge` is the Algorand Global x402 Challenge's
      // leaderboard tag. See the research note in x402.module.ts - the
      // facilitator reads this from `extra.tag` on the built payment
      // requirement (confirmed against a live, already-tagged resource in
      // its own discovery catalog).
      extra: {
        asset: networkConfig.usdcAssetId,
        tag: X402_GLOBAL_CHALLENGE_TAG,
      },
    };

    // Algorand first, built from the same config either way. Concordium is
    // only ever an extra option.
    const requirements = this.appConfigService.concordiumEnabled
      ? await this.resourceServer.buildPaymentRequirementsFromOptions(
          [resourceConfig, this.concordiumOption(priceUsd)],
          context,
        )
      : await this.resourceServer.buildPaymentRequirements(resourceConfig);
    const resourceInfo = {
      // Absolute, not just the path - every resource observed in the
      // facilitator's live discovery catalog is cataloged under a full
      // https://host/path URL. Relies on Fastify's trustProxy (main.ts) to
      // report the real public protocol/host when behind a load balancer.
      // `request.host` (not `.hostname`) - hostname alone drops the port,
      // which broke locally on any non-default port.
      url: `${request.protocol}://${request.host}${request.url}`,
      description: `SiteLenz ${analyzeEndpoint} analysis`,
      mimeType: 'application/json',
    };

    // Bazaar catalog listing: per the facilitator's integration guide
    // (facilitator.goplausible.xyz/guide), a settled payment only gets
    // auto-cataloged into /discovery/resources if the 402 response that
    // preceded it carried a valid `bazaar` extension describing the resource's
    // input/output shape - without a valid one "payments process but the
    // endpoint remains unlisted". Built via the official @x402/extensions
    // helper (see buildBazaarDiscoveryExtension) so it passes the facilitator's
    // own discovery validator; attached on every method since the Doctor /
    // Bazaar crawler only probes with GET.
    const bazaarExtension = buildBazaarDiscoveryExtension(analyzeEndpoint);

    // Merchant identity (optional, per the same guide): controls the name,
    // logo, and categories shown on the facilitator's merchant listing. If
    // omitted entirely, the facilitator falls back to crawling the domain
    // root for OpenGraph tags/llms.txt/agent-card.json - SiteLenz is a pure
    // API with no root HTML page, so that fallback would find nothing.
    // `logo` points at the static file served from public/ (see main.ts).
    const origin = `${request.protocol}://${request.host}`;
    const merchantExtension = {
      'x402-merchant': {
        info: {
          name: 'SiteLenz',
          website: origin,
          logo: `${origin}/logo.png`,
          // The 402 offers every rail the deployment supports, and this
          // listing is about the merchant, so it names each of them.
          categories: this.appConfigService.concordiumEnabled
            ? ['api', 'algorand', 'concordium', 'x402', 'website-analysis']
            : ['api', 'algorand', 'x402', 'website-analysis'],
        },
        schema: {
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          type: 'object',
          properties: {
            name: { type: 'string' },
            website: { type: 'string', format: 'uri' },
            logo: { type: 'string', format: 'uri' },
            categories: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    };

    const extensions = { ...bazaarExtension, ...merchantExtension };

    const rawHeader = request.headers[X402_PAYMENT_HEADER];
    const paymentHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!paymentHeader) {
      throw new X402PaymentRequiredException(
        await this.resourceServer.createPaymentRequiredResponse(
          requirements,
          resourceInfo,
          'Payment required',
          extensions,
        ),
      );
    }

    let paymentPayload: PaymentPayload;
    try {
      paymentPayload = decodePaymentSignatureHeader(paymentHeader);
    } catch {
      throw new X402PaymentRequiredException(
        await this.resourceServer.createPaymentRequiredResponse(
          requirements,
          resourceInfo,
          'Invalid payment signature',
          extensions,
        ),
      );
    }

    const matched = this.resourceServer.findMatchingRequirements(
      requirements,
      paymentPayload,
    );
    if (!matched) {
      throw new X402PaymentRequiredException(
        await this.resourceServer.createPaymentRequiredResponse(
          requirements,
          resourceInfo,
          'No matching payment requirements',
          extensions,
        ),
      );
    }

    const isConcordiumPayment =
      this.appConfigService.concordiumEnabled &&
      matched.network === this.appConfigService.concordium.network;
    const verifyResult = await this.resourceServer.verifyPayment(
      paymentPayload,
      matched,
    );
    if (!verifyResult.isValid) {
      throw new X402PaymentRequiredException(
        await this.resourceServer.createPaymentRequiredResponse(
          requirements,
          resourceInfo,
          verifyResult.invalidReason ?? 'Payment verification failed',
          extensions,
        ),
      );
    }

    // Everything that could still refuse this request happens here, after the
    // payment is known to be good and before any money moves.
    await this.assertRequestCanBeServed(request);

    const payerIdentityProvider = isConcordiumPayment
      ? await this.callerPolicyHookBeforeSettle(verifyResult.payer)
      : undefined;

    // For Concordium, the transaction is persisted before it is submitted, so
    // an unconfirmed settlement is finished later by the reconciler.
    let recordedTx: string | undefined;
    // Goes back to the caller only if THIS request recorded the payment. A
    // repeat of someone else's signed transaction never gets one.
    const statusToken = createStatusToken();
    let ownsRecord = false;
    const pending = (txHash: string) =>
      this.pending(txHash, ownsRecord ? statusToken.token : undefined);
    const settle = () =>
      this.resourceServer.settlePayment(paymentPayload, matched);
    const settleResult = await (
      isConcordiumPayment
        ? runWithSubmissionListener(async (txHash) => {
            const outcome = await this.recordPayment(txHash, {
              endpoint: analyzeEndpoint,
              request,
              requirements: matched,
              payload: paymentPayload,
              payer: verifyResult.payer,
              statusTokenHash: statusToken.hash,
              payerIdentityProvider,
            });
            recordedTx = txHash;
            ownsRecord ||= outcome === 'created';
            // Never submit a recorded transaction a second time.
            if (outcome === 'exists') {
              throw new Error('payment_already_recorded');
            }
          }, settle)
        : settle()
    ).catch(async (error: unknown) => {
      if (recordedTx) throw await pending(recordedTx);
      throw error;
    });
    if (!settleResult.success) {
      if (recordedTx) {
        this.logger.warn(
          `Concordium settlement not confirmed: tx=${recordedTx} reason=${settleResult.errorReason ?? 'unknown'}`,
        );
        throw await pending(recordedTx);
      }
      throw new X402PaymentRequiredException(
        await this.resourceServer.createPaymentRequiredResponse(
          requirements,
          resourceInfo,
          settleResult.errorReason ?? 'Payment settlement failed',
          extensions,
        ),
      );
    }

    if (this.appConfigService.concordiumEnabled) {
      // Persisted with the job, for both networks (P2).
      setPaymentRecord(request, {
        paymentNetwork: matched.network,
        payerAccount: settleResult.payer ?? verifyResult.payer ?? null,
        paymentTxHash: recordedTx ?? (settleResult.transaction || null),
        ...(payerIdentityProvider ? { payerIdentityProvider } : {}),
      });
    }

    // Echo the settlement receipt back on the successful response so payers
    // (and the Doctor's CORS check, which expects this header to exist and
    // be exposed) can read it without a second facilitator/chain lookup.
    const reply = context.switchToHttp().getResponse<FastifyReply>();
    reply.header('PAYMENT-RESPONSE', encodePaymentResponseHeader(settleResult));

    return true;
  }

  /**
   * Throws what the route itself would answer: 404 for anything but POST (the
   * GET probe routes only exist to show the 402), 400 for a bad URL or body.
   * Fastify has already parsed the body by the time a guard runs.
   */
  private async assertRequestCanBeServed(
    request: FastifyRequest,
  ): Promise<void> {
    if (request.method !== 'POST') {
      throw new NotFoundException();
    }
    const body = request.body as { url?: unknown } | null | undefined;
    const url = typeof body?.url === 'string' ? body.url : '';
    const validation = await this.urlValidator.validate(url);
    if (!validation.valid) {
      throw new InvalidUrlException(validation.reason);
    }
    await this.bodyValidation.transform(request.body, {
      type: 'body',
      metatype: CreateAnalyzeJobDto,
    });
    setValidatedNormalizedUrl(request, validation.normalizedUrl);
  }

  /**
   * The place for a caller policy between verify and settle: anything that
   * refuses a caller must do it here, before money moves. Nothing refuses
   * today. It reads which identity provider is behind a Concordium payer (F5,
   * slim): bounded in time, and 'unknown' on any failure, so it never blocks or
   * fails a payment.
   */
  private async callerPolicyHookBeforeSettle(
    payer: string | undefined,
  ): Promise<string> {
    try {
      return (
        (await this.payerIdentity?.identityProviderOf(payer)) ??
        UNKNOWN_IDENTITY_PROVIDER
      );
    } catch {
      return UNKNOWN_IDENTITY_PROVIDER;
    }
  }

  /** Persists a Concordium payment just before its transaction is sent. */
  private async recordPayment(
    txHash: string,
    payment: {
      endpoint: string;
      request: FastifyRequest;
      requirements: PaymentRequirements;
      payload: PaymentPayload;
      payer: string | undefined;
      statusTokenHash: string;
      payerIdentityProvider: string | undefined;
    },
  ): Promise<'created' | 'exists'> {
    const store = this.concordiumPayments;
    const body = payment.request.body as { webhookUrl?: unknown } | undefined;
    const url = getValidatedNormalizedUrl(payment.request);
    const expiry = (
      payment.payload.payload as {
        signedTransaction?: { header?: { expiry?: unknown } };
      }
    ).signedTransaction?.header?.expiry;
    try {
      if (!store || !url || !payment.payer || typeof expiry !== 'number') {
        throw new Error('incomplete payment');
      }
      return await store.record({
        txHash,
        network: payment.requirements.network,
        payer: payment.payer,
        endpoint: payment.endpoint,
        url,
        webhookUrl:
          typeof body?.webhookUrl === 'string' ? body.webhookUrl : null,
        offer: { ...payment.requirements },
        expiresAt: new Date(expiry * 1000),
        statusTokenHash: payment.statusTokenHash,
        payerIdentityProvider: payment.payerIdentityProvider,
      });
    } catch (error) {
      this.logger.error(
        `Cannot record Concordium payment ${txHash}; it was not submitted: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      // The facilitator echoes this message to the client: no internals.
      throw new Error('payment_record_unavailable');
    }
  }

  /** The 202 answer for a recorded payment that is not confirmed. */
  private async pending(
    txHash: string,
    statusToken: string | undefined,
  ): Promise<ConcordiumPaymentPendingException> {
    const statusUrl = `/v1/payments/concordium/${txHash}`;
    const record = await this.concordiumPayments
      ?.find(txHash)
      .catch(() => null);
    return new ConcordiumPaymentPendingException({
      status: record?.status ?? 'pending',
      txHash,
      statusUrl,
      ...(statusToken
        ? {
            statusToken,
            jobStatusUrl: `${statusUrl}/job`,
            message:
              'Payment submitted but not confirmed yet. Do not pay again. Keep statusToken (shown only once) and send it as X-Status-Token to jobStatusUrl for the job id.',
          }
        : {
            message:
              'This payment was already submitted. Do not pay again; check statusUrl.',
          }),
    });
  }

  /** The Concordium payment option for an endpoint priced at `priceUsd`. */
  private concordiumOption(priceUsd: number) {
    const concordium = this.appConfigService.concordium;
    const quote = concordiumQuote(priceUsd, concordium);
    return {
      scheme: 'exact',
      payTo: concordium.sitelenzAccount,
      network: concordium.network as Network,
      price: { amount: quote.amount, asset: concordium.asset },
      maxTimeoutSeconds: concordium.maxTimeoutSeconds,
      // Additive: what the amount was worked out from, so a buyer can check it.
      extra: {
        priceUsd: quote.priceUsd,
        unitsPerUsd: quote.unitsPerUsd,
        ...(quote.configuredPriceUsd
          ? { configuredPriceUsd: quote.configuredPriceUsd }
          : {}),
      },
    };
  }
}
