# 00 - Context

## SiteLenz today (confirmed by the P0 audit unless marked)

Live pay-per-request Website Intelligence API at `https://api.sitelenz.online`. Placed 5th in the Algorand Global x402 Challenge. Paid-analysis count on Algorand mainnet: as stated by Daniel, not re-checked in this pack.

**Stack:** NestJS 11 on Fastify, TypeScript (builds to CommonJS), Prisma 7 (PostgreSQL), Redis + BullMQ, Playwright + Lighthouse, Cheerio, Groq, Cloudinary, x402 `@x402/core`, `@x402/avm`, `@x402/extensions` all at 2.24.0, GoPlausible facilitator, Algorand USDC.

**Deploy:** `Dockerfile` (`node:24`), `deploy/compose.yml` (service `sitelenz-api`, external `alpha` network, bound to `127.0.0.1:3002`), `deploy/scripts/deploy.sh`, `.github/workflows/deploy-production.yml`. Shared Oracle VM. Env examples: `.env.example`, `.env.production.example`, `deploy/.env.example`.

**Endpoints (10, under `/v1/analyze/{name}`):** technology, seo, security, business, ux-accessibility, screenshots, performance, ai-summary, standard, full. Paid `POST`; free status, result, retry. A `GET` 402 probe was the design, but whether every controller still has it is unconfirmed [C78].

**Code map [C70-C75]:**
- Config: `src/config/configuration.ts` (`AppConfiguration`, `networks: Record<'testnet'|'mainnet', NetworkConfig>`), `app-config.service.ts`, `env.validation.ts` (Joi; inactive network keys optional).
- x402: `src/x402/x402.module.ts` (one resource server, one `HTTPFacilitatorClient`, one `ExactAvmScheme`), `x402.guard.ts` (one ResourceConfig; verifies and settles in the guard; ignores `payer`).
- Catalog: `src/analyze/analyze-endpoint-catalog.ts` (`ANALYZE_ENDPOINT_CATALOG`, `withAnalyzePrices()`), feeding `analyze/discovery.controller.ts`, `well-known.controller.ts` (`/.well-known/x402`) and `/health`.
- Discovery: `src/discovery/discovery.controller.ts` serves `/`, `/llms.txt`, `/.well-known/ai-plugin.json`, `agent.json`, `agent-card.json` (both from one `AGENT_CARD` constant), `mcp.json`. Prices hardcoded there.
- Jobs: `BaseAnalyzeController` (createJob, getJob, getResult, retryJob); `queue/queue.constants.ts`; `base-analyze.processor.ts` `completeJob` (:113) and `failJob` (:131); `heavy-analyze-concurrency.service.ts` (in-memory); `crawl-cache.service.ts`.
- Prisma: `AnalyzeJob`, `CrawlObservation`, `AnalyzeWebhookDelivery`, `Screenshot`; 6 migrations.
- Throttling: `app.module.ts`, global 200/min, analysis-create 10/min, in-memory.
- Tests: Jest, 9 suites, 70 tests, `test/app.e2e-spec.ts`. Three pre-existing prettier errors (`discovery.controller.ts:274`, `discovery.controller.spec.ts:55` and `:76`). `npm run lint` uses `--fix`.
- Branch `feat/concordium` from `main` after `dce21a8`. Pack at `docs/`.

## The hackathon [C1-C9]

- Build 19 Nov to 9 Dec 2026, testnet only. Deadline 9 Dec 23:59 UTC (platform locks). Judging 10 to 11 Dec.
- Office hours Tue and Fri 15:00 UTC from 24 Nov.
- Must make meaningful use of at least one: badge, Agent Registry, ERC-8004 Agent Card, x402 with sponsored fees, hosted MCP Server, A2A.
- "Projects must start from an agent you already run." Whether SiteLenz counts is not confirmed [C7].
- Judged on depth of identity, registry and payments; route to mainnet and real users; works end to end; real problem. Tx counts do not matter.
- Submit: description, public repo, video of 3 min max, CCDExplorer link, go-live plan.

## The idea in one line

SiteLenz becomes a registered, badge-carrying agent that other agents can hire and pay on Concordium with sponsored fees, whose reports anyone can prove were produced by that agent, usable from any MCP client.

## Key facts that shape the design

- x402 on Concordium needs a facilitator that sponsors fees. No official public testnet facilitator is known [C29a], so SiteLenz runs one itself, in-process [C36].
- The sponsor (`feePayer`) must not be the recipient (`payTo`) per spec [C15]. Two accounts.
- The caller never needs CCD for fees. The caller still needs the payment asset. On testnet that asset is CCD [C26, C27].
- The Agent Card hash is over the raw HTTP body [C43]. The card is served from a committed file, byte for byte.
- No x402 upgrade needed: `@x402/concordium@2.24.0` matches the installed core [C30].
- Jest cannot load `@concordium/web-sdk` [C34]. Concordium code sits behind adapters that tests mock; a plain-Node smoke script exercises the real packages.
