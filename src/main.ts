import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import fastifyCors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { applyConfiguredPrices } from './common/openapi-prices';
import { AppConfigService } from './config';
import { createValidationPipe } from './common/pipes/validation-pipe';
import { isConcordiumEnabled } from './config/configuration';
import { documentConcordiumPendingResponse } from './payments/concordium-openapi';

const processLogger = new Logger('Process');

// This is a long-running worker process, not a request/response script - a
// third-party library throwing from an async callback outside any promise
// chain we control (observed from Lighthouse's internal CDP session
// handling) must not take the whole server down along with every other
// in-flight analysis. Log and keep running rather than let Node's default
// behavior (crash) apply.
process.on('uncaughtException', (error) => {
  processLogger.error(`Uncaught exception: ${error.message}`, error.stack);
});
process.on('unhandledRejection', (reason) => {
  const error = reason instanceof Error ? reason : new Error(String(reason));
  processLogger.error(`Unhandled rejection: ${error.message}`, error.stack);
});

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // trustProxy: deployed behind a platform load balancer (Railway/Render/
    // etc.) - without it, req.ip is always the proxy's address (breaking
    // per-IP rate limiting) and req.protocol/hostname report the internal
    // http:// hop instead of the real public https:// origin (which the
    // x402 guard uses to build the resource URL the GoPlausible facilitator
    // catalogs for Bazaar discovery).
    new FastifyAdapter({ trustProxy: true }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());

  app.useGlobalPipes(createValidationPipe());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SiteLenz')
    .setDescription(
      'SiteLenz is a pay-per-request Website Intelligence API. Give it a URL and get structured analysis of its technology, SEO, security, business, UX/accessibility, performance, screenshots, and more. Built for applications and AI agents, with each request paid in USDC through x402.',
    )
    .setVersion('1.0')
    .addServer(app.get(AppConfigService).publicBaseUrl)
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  // The decorators carry example prices; the document shows the configured ones.
  applyConfiguredPrices(document, app.get(AppConfigService).analyzePrices);
  // With Concordium on, paid routes can also answer 202.
  if (isConcordiumEnabled()) documentConcordiumPendingResponse(document);
  SwaggerModule.setup('docs', app, document, {
    customSiteTitle: 'SiteLenz - Website Intelligence API',
    customfavIcon: '/logo.png',
  });

  // NestJS's enableCors() doesn't correctly wire up preflight OPTIONS routes
  // under the Fastify adapter - register the Fastify plugin directly instead.
  await app.register(fastifyCors, {
    origin: '*',
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'X-PAYMENT',
      'X-Payment',
      'PAYMENT-SIGNATURE',
      'Authorization',
      // The status token of an unconfirmed Concordium payment.
      ...(isConcordiumEnabled() ? ['X-Status-Token'] : []),
    ],
    // PAYMENT-REQUIRED (402 challenge) and PAYMENT-RESPONSE (settlement
    // receipt on success) are response headers a browser-based payer reads
    // across origins - without exposing them here the browser silently
    // hides both from client JS (flagged by a live x402 Doctor report).
    exposedHeaders: ['X-PAYMENT', 'PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'],
    preflight: true,
    optionsSuccessStatus: 200,
  });

  // Serves public/ assets (e.g. GET /logo.png, GET /og-image.png) at both root
  // and /public/ - referenced by Open Graph metadata, social preview scrapers,
  // and the x402-merchant extension (see x402.guard.ts). process.cwd(), not a
  // __dirname-relative path, for the same reason configuration.ts reads
  // package.json that way: ts-node (dev) and dist/src/main.js (prod) sit at
  // different depths from the repo root, but both run with cwd set to it.
  await app.register(fastifyStatic, {
    root: join(process.cwd(), 'public'),
  });

  await app.register(fastifyStatic, {
    root: join(process.cwd(), 'public'),
    prefix: '/public/',
    decorateReply: false,
  });

  // Default 3002 to match the Dockerfile's EXPOSE/HEALTHCHECK and
  // deploy/compose.yml's "127.0.0.1:3002:3002" mapping - so the container is
  // reachable and its healthcheck passes even when PORT is not set in the env.
  const port = process.env.PORT ?? 3002;
  await app.listen(port, '0.0.0.0');
}
void bootstrap();
