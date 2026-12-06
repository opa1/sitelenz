# SiteLenz on Concordium

**A production website-intelligence API that AI agents already call, now with a Concordium identity, Concordium payments and reports they can prove.**

SiteLenz takes a URL and returns structured analysis of its technology, SEO, security, business signals, UX and accessibility, performance and screenshots, with an optional AI summary. It is a live, paid service: ten `/v1/analyze/*` endpoints, each behind one x402 micropayment, running in production today on Algorand USDC. This branch (`feat/concordium`) is the SiteLenz entry for the Concordium Trusted Agents Hackathon. It adds a second way to pay and a way to trust the answer. Everything Concordium is switched on by one flag (`CONCORDIUM_ENABLED`); with the flag off the service behaves exactly as it does in production.

> **Status: Concordium testnet only.** The hosted entry runs on `staging.sitelenz.online` with test CCD. Nothing here touches mainnet or production. See [Honest limits](#honest-limits).

## The problem

An agent that buys a report from another agent has three questions it cannot answer today. Who is this agent really? Did I pay the price it advertised, without a human or a gas account in the loop? And can I show someone later that this report is the one that was delivered? A website-analysis API makes the questions concrete, because the reports are used to make decisions and the buyer is often a program.

## What the Concordium entry does

| Capability | What it gives an agent | Where to look |
|---|---|---|
| **Identity and badge** | SiteLenz is a registered agent with a valid badge. A buyer can check it before paying. | Agent token `1597`, badge address `JyP9V3C49yuXdooQF4fSA` |
| **CIS-8004 registry entry** | The agent's card (what it sells, where, at what price) is pinned on chain by hash, so the card cannot change silently. | Registry `<12802,0>` on testnet; card at `/.well-known/agent-card.v2.json` |
| **CCD payments over x402, fees sponsored** | The buyer pays the price in CCD and nothing else. A sponsor account pays the network fee. | `POST /v1/analyze/*` answers `402` with a CCD offer next to the Algorand one |
| **Reports provable on chain** | Each report is hashed (SHA-256 over RFC 8785 canonical JSON) and the hash is anchored in a Concordium RegisterData transaction. Anyone can recompute it. | `GET /v1/proofs/{analyzeJobId}`, `POST /v1/proofs/verify` (free) |
| **Payer identity** | A report says which identity provider vouched for the paying account (for example Concordium's testnet provider), never who the person is. | `payerIdentity` in the report |
| **MCP server with trust check and spend caps** | An agent can use SiteLenz as tools. The server checks the seller's badge before it signs anything and refuses to spend above its limits. | `mcp-server/` (local) and the hosted endpoint below |

## How it fits together

```mermaid
flowchart LR
  Agent["Buyer agent<br/>(MCP client or x402 client)"] -->|"1. POST /v1/analyze/technology"| API["SiteLenz API<br/>NestJS + Fastify"]
  API -->|"2. 402 with CCD offer<br/>payTo = A, feePayer = B"| Agent
  Agent -->|"3. signed CCD transfer<br/>(PAYMENT-SIGNATURE)"| API
  API -->|"4. verify, add sponsor signature, submit"| Chain[("Concordium testnet")]
  API -->|"5. 202 + job id"| Agent
  API --> Queue["BullMQ queues<br/>crawl + analyze"]
  Queue -->|"report"| DB[("Postgres")]
  Queue -->|"6. hash the report"| Anchor["Anchor worker"]
  Anchor -->|"RegisterData sitelenz:v1:hash"| Chain
  Agent -->|"7. GET /v1/proofs/id"| API
  API -->|"compare hash with anchor"| Chain
  Agent -.->|"badge check before paying"| Registry["Agent registry<br/>CIS-8004 token 1597"]
```

Three accounts take part. **A** is SiteLenz: it receives the payment, owns the registry entry and signs the anchors. **B** is the sponsor: it pays the network fee of each payment. **C** is a buyer used for the demo. The sponsor and the seller are different accounts by rule.

## Live

All of this is on testnet.

| What | Where |
|---|---|
| API | https://staging.sitelenz.online |
| Endpoint catalog | https://staging.sitelenz.online/v1/analyze |
| Agent Card (registered, version 2) | https://staging.sitelenz.online/.well-known/agent-card.v2.json |
| Hosted MCP server | https://mcp-staging.sitelenz.online/mcp (guide: https://mcp-staging.sitelenz.online/docs) |
| Badge check | https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9V3C49yuXdooQF4fSA |
| Agent token | `1597` in registry `<12802,0>`, badge address `JyP9V3C49yuXdooQF4fSA` |

Public wallet addresses (testnet):

| Account | Role | Address |
|---|---|---|
| A | SiteLenz: `payTo`, agent owner, anchor signer | `3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht` |
| B | Sponsor: pays the network fee | `4HChUCpMkoH4kR8YC53hVXah4m9DuXb6z8YRXR1oneS6ytXeC3` |
| C | Demo buyer | `3kLEaozmQ8jJsjEcghs48qVJ5aSG1ZSw3KgQg8viWsiuaahd2o` |

Keys are never in this repository. They live in local `.env` files that are ignored by git.

## Evidence on chain

Every transaction below can be opened on CCDExplorer. Registration, `set-uri`, the anchor and the payment were all made by this code.

| Step | Transaction |
|---|---|
| Registration of the agent (token 1597) | [`2bd20449…2b0a9f`](https://ccdexplorer.io/testnet/transaction/2bd20449334b83bb3ed2054ff08ab2ada6b66103aa6a9962cf5d31965f2b0a9f) |
| `set-uri`: the agent points at the version 2 card, whose hash is on chain | [`cb8cd47d…39cd5c4`](https://ccdexplorer.io/testnet/transaction/cb8cd47d9cc80911e3e11da7cae3fdd6a2557e42e1ffd50d548f1b1ef39cd5c4) |
| Report anchor (`sitelenz:v1:<report hash>`) | [`30976561…adf80`](https://ccdexplorer.io/testnet/transaction/309765618810083335490c753be5e24d671deefb42ae09f8fd602bf13cbadf80) |
| CCD payment for a report, fee paid by the sponsor | [`980924b6…39359`](https://ccdexplorer.io/testnet/transaction/980924b6bbbc277c032fd615e2e5fe6798f4dcfd2e134fa83e4107e0c6f39359) |

The full hashes are in the links. The registration and `set-uri` records are in [`agent-card/`](agent-card/README.md). Every claim in `docs/` is tagged VERIFIED or UNVERIFIED in the [verification ledger](docs/04-VERIFICATION-LEDGER.md).

## Quickstart

Requirements: Node.js 22 or newer, Docker (for Postgres and Redis), and a free Groq key and Cloudinary account if you want to run analyses. The unit tests need none of them.

```bash
git clone https://github.com/opa1/sitelenz.git
cd sitelenz
git checkout feat/concordium
npm ci
npm test                      # 400+ backend tests, no network or keys needed

cd mcp-server
npm ci
npm test                      # MCP server tests
cd ..
```

Run it against local Postgres and Redis. With `CONCORDIUM_ENABLED=false` (the default in `.env.example`) you get the production behaviour; set it to `true` and fill the `CONCORDIUM_*` values (see `.env.example` and `staging/env.example`) for the Concordium features.

```bash
cp .env.example .env          # fill in the required values
docker compose up -d postgres redis
npx prisma migrate deploy
npm run start:dev             # http://localhost:3002/docs
```

Try the hosted staging entry without installing anything:

```bash
curl -s https://staging.sitelenz.online/v1/analyze | head -c 400
curl -s -X POST https://staging.sitelenz.online/v1/analyze/technology \
  -H 'content-type: application/json' -d '{"url":"https://example.com"}'
# 402: the offer lists CCD on Concordium testnet and USDC on Algorand
```

To buy a report with an agent, use the [MCP server](mcp-server/README.md): it holds your demo account's key locally, checks SiteLenz's badge first, and will not spend more than `MAX_PER_CALL_CCD` (400) or `MAX_PER_SESSION_CCD` (600).

## Pricing in CCD

A Concordium payment is the endpoint's USD price, raised to a floor if one is set, converted at **394 CCD per USD** (`CONCORDIUM_PRICE_UNITS_PER_USD`). The floor is `CONCORDIUM_MIN_PRICE_USD`; it applies to the Concordium offer only, per endpoint, as the higher of the two prices. The Algorand USDC offer is never changed. The 402 answer, the discovery files, `GET /v1/analyze`, the MCP spend-cap check and the payment check all use the same amount.

**Why a floor.** The sponsor pays the network fee on every payment, and a report is anchored with a second transaction. Measured on Concordium testnet on 5 Dec 2026, a sponsored transfer costs about **5.919 CCD** and an anchor (539 energy) about **5.024 CCD**, about 10.94 CCD together. The fee follows the chain's exchange rate (5.49 CCD for a transfer on 28 Nov, 5.92 CCD on 5 Dec), so these are dated measurements, not constants. Six endpoints are priced below the transfer fee alone, so without a floor each payment loses the sponsor money.

| Endpoint | USD | CCD, no floor | CCD, floor 0.035 USD |
|---|---|---|---|
| `technology`, `security` | 0.002 | 0.788 | **13.79** |
| `seo`, `business` | 0.003 | 1.182 | **13.79** |
| `ux-accessibility` | 0.008 | 3.152 | **13.79** |
| `screenshots` | 0.01 | 3.94 | **13.79** |
| `performance` | 0.015 | 5.91 | **13.79** |
| `ai-summary` | 0.035 | 13.79 | 13.79 |
| `standard` | 0.40 | 157.6 | 157.6 |
| `full` | 0.80 | 315.2 | 315.2 |

The 402 offer itself shows how its amount is worked out, so a buyer can check it: the Concordium offer's `extra` has `priceUsd` (the USD price used, after the floor), `unitsPerUsd`, and `configuredPriceUsd` when a floor raised the price; the catalog entries carry the same.

**Today.** The floor is `0` on staging, so the offer for `technology` is 0.788 CCD, below the fee. The floor is built and tested, and was checked on a local flag-on build at both `0` and `0.035` (the 402 amounts above are what that build returned). It is not switched on anywhere.

**Margin at 0.035 USD.** The floor of 13.79 CCD covers the transfer (5.919 CCD) with 7.87 CCD to spare, and the transfer plus a per-report anchor (10.943 CCD) with about 2.85 CCD to spare, which is 0.0072 USD at 394 CCD per USD. That margin moves with the fee.

**Batched anchoring** (one transaction holding the Merkle root of many reports; not built) would take the anchor off each payment, so the floor could drop toward **0.02 USD** (7.88 CCD): the transfer fee plus a share of an anchor, with about 1.96 CCD to spare at the 5 Dec fee. Until it is built, 0.035 is the floor to use.

---

## Honest limits

- **Testnet only.** The Concordium entry runs on `staging.sitelenz.online` with test CCD. Production (`api.sitelenz.online`) does not have these features and has not been touched.
- **Without a price floor the cheapest endpoints lose money.** On staging the floor is `0`, so `technology` costs the buyer 0.788 CCD while a sponsored transfer costs the sponsor about 5.919 CCD (measured 5 Dec 2026). With the planned floor of 0.035 USD it is 13.79 CCD. See [Pricing in CCD](#pricing-in-ccd). The floor is built and tested but not switched on.
- **Public node limits.** The service and the MCP server use Concordium's public testnet gRPC node and registry, which rate-limit per IP (HTTP 429). Under load, reads and anchors retry; they can be slow.
- **A report's job id cannot be recovered if the connection drops before the `202` reaches the buyer.** The payment can already be settled. The job exists, but the buyer has no id for it. The hosted MCP server returns the id with every result so the buyer can fetch and verify it later; a lost response is not recoverable.
- **Anchors take time.** A report is anchored in the background after it completes. Until the transaction is final, `verify` answers `pending` (with the transaction hash), never `valid`. A different report is `invalid` immediately, whatever the state of the anchor.
- **Verification checks the agent as it is now.** If the agent is revoked, earlier reports stop verifying.

## Go-live plan

What it takes to move this from testnet to mainnet. The numbers come from the [ledger](docs/04-VERIFICATION-LEDGER.md) and [roadmap](docs/05-ROADMAP.md).

1. **Mainnet accounts** A and B, with a real identity (Concordium ID).
2. **Register on the mainnet registry** with the card hosted at `api.sitelenz.online`. This is a separate entry from the testnet one, which is not moved.
3. **Price floor.** Set `CONCORDIUM_MIN_PRICE_USD` to about `0.02` once anchoring is batched (about `0.035` if every payment is anchored on its own), so each payment covers its fees.
4. **Batched anchoring.** One RegisterData holding the Merkle root of many report hashes, each report keeping its path. Not built; reports are anchored one by one until then.
5. **Sponsor monitoring.** `/health` reports a low sponsor balance, but nothing acts on it yet. Needs an external alert that treats a lasting `null` as an alarm.
6. **CIS-8 Algorand binding** of the agent (planned; not built).
7. **Hotfix on `main`, separate from this branch and only with approval:** (a) charge-then-refuse: a paid request whose body the route rejects, or a paid `GET` on a probe route, is settled and then answered 400 or 404, so the caller is charged and gets no job; (b) the advertised prices in the discovery files do not match the configured ones (the technology endpoint shows `$0.01` and charges `$0.002`). Both are fixed on this branch (see [open questions](docs/07-OPEN-QUESTIONS.md)) and neither has been applied to production.
8. **Publish the MCP server to npm.**

---

## The service

The rest of this file describes the service itself, which is the same with Concordium on or off.

---

## How It Works

1. A client discovers what's available via `GET /v1/analyze` (or `GET /.well-known/x402` for the x402 Bazaar manifest) - both list all ten endpoints with their current price and description.
2. The client sends `POST /v1/analyze/{endpoint}` with `{ url, webhookUrl? }` - the same shape for all ten endpoints.
3. For a URL-crawling endpoint, the URL is validated first - protocol allowlist, DNS resolution, and rejection of private/reserved/loopback addresses (SSRF protection) - before any payment is enforced, so an invalid or unsafe URL never charges the caller.
4. The request must carry a `PAYMENT-SIGNATURE` header. If it is missing or invalid, the API responds `402 Payment Required` with the x402 payment requirements: an Algorand `exact`-scheme USDC transfer, priced per endpoint (`GET /v1/analyze/{endpoint}` returns the same 402 challenge with no side effects, for the x402 Doctor / Bazaar crawler to probe).
5. The client signs the required USDC transfer (via any x402-compatible Algorand client, such as `@x402/core` + `@x402/avm`) and retries the same request with the `PAYMENT-SIGNATURE` header attached.
6. The x402 guard verifies and settles the payment against the GoPlausible facilitator. Once settled, a job is enqueued on that endpoint's own BullMQ queue under a generated `sl_aj_*` analyze-job id, and the request returns `200` immediately with `status: "queued"`.
7. Before doing any work, the worker checks the crawl cache (`CrawlObservation`, keyed by normalized URL + crawl type, TTL-bound): lightweight endpoints (technology/seo/security/business) accept either a cached `lightweight` (plain HTTP fetch) or `full` (Playwright) observation; heavy endpoints (performance/ux-accessibility/screenshots/ai-summary/standard/full) require a `full` one. A prior heavy-endpoint crawl of the same URL therefore speeds up a subsequent lightweight call on it too, and repeat heavy/composite calls within the TTL skip re-launching a browser session entirely.
8. On a cache miss, a lightweight job does a plain HTTP fetch + Cheerio parse (no browser); a heavy job launches a shared Playwright browser context, runs a Lighthouse audit, and (for `screenshots`/`standard`/`full`) captures and uploads a desktop screenshot (plus a mobile screenshot for `screenshots`/`full`) to Cloudinary.
9. Individual endpoints run their one analyzer over the observations; `ai-summary`/`standard`/`full` run all six (Technology, SEO, Security, Performance, Business, UX) in sequence, `full` in deep mode.
10. `ai-summary`, `standard`, and `full` send the condensed analyzer output to Groq for AI interpretation (summary, strengths/weaknesses, notable findings, recommendations) - `ai-summary` returns just that interpretation, `standard`/`full` bundle it alongside the full analyzer output. If the AI call fails, a fallback stub is stored instead of failing the whole job.
11. The result is persisted on the job and its status flips to `completed`. If a `webhookUrl` was supplied, an HMAC-signed webhook is enqueued for delivery (with automatic retries); regardless, the result becomes retrievable via `GET /v1/analyze/{endpoint}/:id/result`. A `failed` job can be re-queued via `POST /v1/analyze/{endpoint}/:id/retry`.

---

## Endpoints & Pricing

| Endpoint | Price | Crawl | What it returns |
|---|---|---|---|
| `technology` | $0.002 | lightweight | Framework/CMS/CDN/analytics/payments/CSS-framework/font detection with confidence scores |
| `seo` | $0.003 | lightweight | Title, meta description, canonical, robots directives, Open Graph, Twitter Card, headings, image alt coverage, structured data, Lighthouse SEO score |
| `security` | $0.002 | lightweight | HTTPS/mixed-content check, security headers (HSTS, CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy), security score |
| `business` | $0.003 | lightweight | Business identity, contact/support/pricing signals, CTA detection, business model signals (SaaS/e-commerce/marketplace) |
| `performance` | $0.015 | heavy (Playwright + Lighthouse) | Core Web Vitals (LCP, CLS, FCP, TBT, TTFB), page weight, resource inventory, third-party domain analysis |
| `ux-accessibility` | $0.008 | heavy | Viewport config, navigation, forms, CTA presence, content/hero detection, mobile UX, reading experience, Lighthouse accessibility audit |
| `screenshots` | $0.01 | heavy | Desktop (1280x720) + mobile (390x844) viewport screenshots, uploaded to Cloudinary |
| `ai-summary` | $0.035 | heavy, all 6 analyzers | Crawls the URL, runs all six analyzers internally, and returns just the AI-generated summary/strengths/weaknesses/recommendations (not the analyzer sections themselves) |
| `standard` | $0.40 | heavy, all 6 analyzers | Full report: all six analyzers (non-deep), a desktop screenshot, and an AI interpretation |
| `full` | $0.80 | heavy, all 6 analyzers (deep) | Everything in `standard`, plus deep-mode signals on every analyzer (JS dependency tree, robots.txt/sitemap/hreflang, TLS/cookie audit, resource inventory/third-party analysis, nav/footer/pricing extraction), a mobile screenshot, and an expanded AI interpretation |

Prices are set via env vars (see [Environment Variables](#environment-variables)) and can change without a code deploy - just update the var and restart.

---

## API Reference

Every `/v1/analyze/{endpoint}` route (all ten) follows the same four-route pattern:

- **`POST /v1/analyze/{endpoint}`** - queues a job. Requires x402 payment. Body: `{ "url": "https://example.com", "webhookUrl": "https://myapp.com/webhooks/sitelenz" }` (`webhookUrl` optional) - identical for all ten endpoints.
- **`GET /v1/analyze/{endpoint}`** - same x402 402 challenge as the `POST`, no side effects. Exists for the x402 Doctor / Bazaar discovery crawler, which always probes with `GET`.
- **`GET /v1/analyze/{endpoint}/:id`** - job status/progress. No payment required.
- **`GET /v1/analyze/{endpoint}/:id/result`** - the stored result once `status` is `completed`; `202` with a pending message otherwise. No payment required.
- **`POST /v1/analyze/{endpoint}/:id/retry`** - re-queues a `failed` job. No payment required.

### POST /v1/analyze/technology

Response - `200 OK` (payment settled, job queued):

```json
{
  "analyzeJobId": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
  "status": "queued",
  "endpoint": "technology",
  "createdAt": "2026-09-08T12:00:00.000Z"
}
```

Response - `402 Payment Required` (no or invalid `PAYMENT-SIGNATURE` header):

```json
{
  "x402Version": 2,
  "error": "Payment required",
  "resource": {
    "url": "https://api.sitelenz.online/v1/analyze/technology",
    "description": "SiteLenz technology analysis",
    "mimeType": "application/json"
  },
  "accepts": [
    {
      "scheme": "exact",
      "network": "algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=",
      "asset": "10458941",
      "amount": "10000",
      "payTo": "RECEIVER_ALGORAND_ADDRESS",
      "maxTimeoutSeconds": 60,
      "extra": {
        "asset": "10458941",
        "tag": "x402-global-challenge"
      }
    }
  ]
}
```

Full x402 flow with curl (same pattern for every endpoint - swap the path and, for `standard`/`full`/`performance`, expect a longer time-to-completion since those launch a browser):

```bash
# 1. Initial request - no payment attached, gets 402 back
curl -i -X POST https://api.sitelenz.online/v1/analyze/technology \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}'

# 2. Sign the payment described in the 402 response using an x402-compatible
#    Algorand client, then retry with the signed payload attached
curl -i -X POST https://api.sitelenz.online/v1/analyze/technology \
  -H "Content-Type: application/json" \
  -H "PAYMENT-SIGNATURE: <base64-encoded signed payment payload>" \
  -d '{"url":"https://example.com"}'
```

### GET /v1/analyze/{endpoint}/:id

```json
{
  "analyzeJobId": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
  "endpoint": "technology",
  "status": "running",
  "progressStage": "analyzing",
  "createdAt": "2026-09-08T12:00:00.000Z",
  "completedAt": null
}
```

`status` is one of: `queued`, `running`, `completed`, `failed`. `progressStage` is a finer-grained stage string while `status` is `running` - stage names vary by endpoint (e.g. `resolving_observations`, `analyzing`, `taking_screenshots`, `ai_analysis`, `storing_results`, `sending_webhook`).

### GET /v1/analyze/{endpoint}/:id/result

No payment required - the job was already paid for at creation.

Response - `200 OK` once the job has completed: the endpoint's result object (see [Result Shapes](#result-shapes)).

Response - `202 Accepted` while queued, running, or if it failed:

```json
{
  "analyzeJobId": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
  "status": "running",
  "message": "Analysis not yet complete"
}
```

Response - `404 Not Found` if the id does not exist.

### GET /v1/analyze

Catalog of all ten endpoints - no payment required. Lets an agent discover what's available without reading Swagger.

```json
{
  "endpoints": [
    {
      "path": "/v1/analyze/technology",
      "method": "POST",
      "price": "$0.01",
      "description": "Detects frontend frameworks, CMS, CDN, analytics, payment providers, CSS libraries, and fonts from HTTP headers, DOM markers, and script analysis.",
      "async": true,
      "resultPath": "/v1/analyze/technology/:id/result"
    }
  ]
}
```

### GET /health

```json
{
  "status": "ok",
  "network": "testnet",
  "version": "0.0.1",
  "timestamp": "2026-09-08T12:00:00.000Z",
  "architecture": "v2",
  "endpoints": 10
}
```

---

## x402 Payment Flow

SiteLenz speaks x402 protocol v2 over Algorand. On the client side, the same ecosystem libraries this backend uses on the server (`@x402/core` and `@x402/avm`) can drive the payment automatically - there is no separate `@x402/client` package; the client-side pieces live at the `@x402/core/client` and `@x402/avm/exact/client` subpaths.

A minimal automated client:

```javascript
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { ExactAvmScheme } from '@x402/avm/exact/client';

// Any signer implementing { address, signTransactions() } works - a
// Pera/Lute wallet adapter in a browser, or an Algorand SDK account in a
// script or agent.
const signer = {
  address: process.env.ALGO_ADDRESS,
  async signTransactions(txns, indexesToSign) {
    // sign the given transactions with your Algorand account/wallet
  },
};

const client = new x402Client();
client.register(
  'algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=', // testnet CAIP-2 id
  new ExactAvmScheme(signer),
);
const http = new x402HTTPClient(client);

async function analyzeUrl(url) {
  const endpoint = 'https://api.sitelenz.online/v1/analyze/technology';
  const body = JSON.stringify({ url });
  const headers = { 'Content-Type': 'application/json' };

  let res = await fetch(endpoint, { method: 'POST', headers, body });

  if (res.status === 402) {
    const paymentRequired = http.getPaymentRequiredResponse(
      (name) => res.headers.get(name),
      await res.json(),
    );
    const paymentPayload = await client.createPaymentPayload(paymentRequired);
    const paymentHeaders = http.encodePaymentSignatureHeader(paymentPayload);

    res = await fetch(endpoint, {
      method: 'POST',
      headers: { ...headers, ...paymentHeaders },
      body,
    });
  }

  return res.json();
}
```

An AI agent integrating against SiteLenz follows the same pattern: attempt the request, catch the `402`, sign and attach payment, retry once. No manual wallet interaction is required once a signer is configured. An agent that wants to discover endpoints and prices programmatically first can hit `GET /v1/analyze` or `GET /.well-known/x402` rather than reading this document.

---

## Result Shapes

Each single-analyzer endpoint (`technology`, `seo`, `security`, `business`, `performance`, `ux-accessibility`) returns just that analyzer's own object - e.g. `GET /v1/analyze/technology/:id/result`:

```json
{
  "technologies": [
    {
      "name": "Nginx",
      "category": "infrastructure",
      "confidence": 0.9,
      "evidence": ["Server response header: nginx"]
    }
  ]
}
```

`screenshots` returns:

```json
{
  "desktop": {
    "url": "https://res.cloudinary.com/demo/image/upload/v1/sitelenz/screenshots/sl_aj_xxx/sl_aj_xxx-desktop.png",
    "cloudinaryPublicId": "sitelenz/screenshots/sl_aj_xxx/sl_aj_xxx-desktop",
    "takenAt": "2026-09-08T12:00:45.000Z"
  },
  "mobile": {
    "url": "https://res.cloudinary.com/demo/image/upload/v1/sitelenz/screenshots/sl_aj_xxx/sl_aj_xxx-mobile.png",
    "cloudinaryPublicId": "sitelenz/screenshots/sl_aj_xxx/sl_aj_xxx-mobile",
    "takenAt": "2026-09-08T12:00:47.000Z"
  }
}
```

`ai-summary` crawls and analyzes the URL internally like `standard`/`full`, but returns only the AI section (not the six analyzer sections):

```json
{
  "url": "https://example.com",
  "ai": {
    "summary": "...",
    "strengths": ["..."],
    "weaknesses": ["..."],
    "notableFindings": ["..."],
    "technicalInterpretation": "...",
    "businessInterpretation": "...",
    "recommendations": [{ "priority": "medium", "category": "security", "finding": "..." }],
    "modelUsed": "openai/gpt-oss-120b",
    "interpretedAt": "2026-09-08T12:00:42.000Z"
  },
  "metadata": {
    "completedAt": "2026-09-08T12:00:45.000Z",
    "durationMs": 18234,
    "cacheHit": false
  }
}
```

`standard` and `full` return the composite report - every analyzer section, `screenshots` (desktop only for `standard`; desktop + mobile for `full`), `ai`, and `metadata`:

```json
{
  "analyzeJobId": "sl_aj_01j8z9k3n8v5w6x7y8z9a0b1c2",
  "url": "https://example.com",
  "endpoint": "full",
  "website": {
    "finalUrl": "https://example.com/",
    "statusCode": 200,
    "redirectChain": []
  },
  "technology": { "technologies": [], "additionalLibraries": [] },
  "seo": { "title": { "present": true, "value": "Example Domain", "length": 14, "issues": ["too_short"] }, "robotsTxt": { "present": true, "allowsIndexing": true } },
  "security": { "https": { "enabled": true, "mixedContent": false }, "securityScore": 65, "tlsCertificate": { "valid": true, "daysUntilExpiry": 72 } },
  "performance": { "lighthouse": { "performanceScore": 97, "accessibilityScore": 88 }, "resourceInventory": {}, "thirdParty": { "domains": [], "percent": 0 } },
  "business": { "businessName": { "value": "Example", "source": "inferred" }, "pricingLinks": [] },
  "ux": { "viewport": { "hasViewportMeta": true }, "mobile": { "mobileViewportConfigured": true } },
  "ai": {
    "summary": "...",
    "strengths": ["..."],
    "weaknesses": ["..."],
    "recommendations": [],
    "modelUsed": "openai/gpt-oss-120b",
    "interpretedAt": "2026-09-08T12:00:42.000Z"
  },
  "screenshots": {
    "desktop": { "url": "https://res.cloudinary.com/...", "cloudinaryPublicId": "...", "takenAt": "..." },
    "mobile": { "url": "https://res.cloudinary.com/...", "cloudinaryPublicId": "...", "takenAt": "..." }
  },
  "metadata": {
    "completedAt": "2026-09-08T12:00:45.000Z",
    "durationMs": 18234,
    "cacheHit": false
  }
}
```

`additionalLibraries` (technology), `robotsTxt`/`sitemap`/`hreflang` (seo), `tlsCertificate`/cookie audit (security), `resourceInventory`/`thirdParty` (performance), pricing/nav/footer links (business), and `mobile`/reading-experience signals (ux) are only populated in deep mode, i.e. by `full` - `standard` omits them.

---

## Stack

- NestJS
- Fastify
- TypeScript
- PostgreSQL
- Prisma
- Redis
- BullMQ
- Playwright
- Lighthouse
- Cheerio
- Groq
- Cloudinary
- x402
- Algorand

---

## Environment Variables

### App

| Variable | Description |
|---|---|
| `PORT` | HTTP port the server listens on (default `3000`) |
| `NETWORK` | Active Algorand network: `testnet` or `mainnet` (default `testnet`) |

### Database

| Variable | Description |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string used by Prisma |

### Redis

| Variable | Description |
|---|---|
| `REDIS_URL` | Redis connection string used by BullMQ for the per-endpoint analyze queues and the analyze-webhook queue |

### Algorand / x402 (Testnet)

| Variable | Description |
|---|---|
| `TESTNET_ALGORAND_NODE_URL` | Algod node URL for testnet (required when `NETWORK=testnet`) |
| `TESTNET_X402_FACILITATOR_URL` | x402 facilitator URL used to verify/settle testnet payments |
| `TESTNET_PAY_TO_ADDRESS` | Algorand address that receives testnet payments (required when `NETWORK=testnet`) |
| `TESTNET_USDC_ASSET_ID` | Testnet USDC ASA id (required when `NETWORK=testnet`) |

### Algorand / x402 (Mainnet)

| Variable | Description |
|---|---|
| `MAINNET_ALGORAND_NODE_URL` | Algod node URL for mainnet (required when `NETWORK=mainnet`) |
| `MAINNET_X402_FACILITATOR_URL` | x402 facilitator URL used to verify/settle mainnet payments |
| `MAINNET_PAY_TO_ADDRESS` | Algorand address that receives mainnet payments (required when `NETWORK=mainnet`) |
| `MAINNET_USDC_ASSET_ID` | Mainnet USDC ASA id (required when `NETWORK=mainnet`) |

### Cloudinary

| Variable | Description |
|---|---|
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name used to store analysis screenshots |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |

### Groq

| Variable | Description |
|---|---|
| `GROQ_API_KEY` | API key for Groq, used for AI report interpretation |
| `GROQ_MODEL` | Groq chat model id (default `openai/gpt-oss-120b`) |

### Analysis Config

| Variable | Description |
|---|---|
| `WEBHOOK_SECRET` | Secret used to HMAC-sign outgoing webhook deliveries |
| `ANALYSIS_CACHE_TTL_HOURS` | How long a crawl observation is served from cache before it expires (default `48`) |
| `MAX_CONCURRENT_ANALYSES` | Max heavy (Playwright) jobs processed concurrently across all browser-backed endpoints (default `3`) |
| `ANALYSIS_TIMEOUT_MS` | Per-crawl timeout in milliseconds (default `120000`) |

### Endpoint Pricing (USD)

One var per `/v1/analyze/*` endpoint. Change the value and restart to reprice an endpoint - no code change needed.

| Variable | Description |
|---|---|
| `ANALYZE_PRICE_TECHNOLOGY` | Price for `POST /v1/analyze/technology` (suggested `0.002`) |
| `ANALYZE_PRICE_SEO` | Price for `POST /v1/analyze/seo` (suggested `0.003`) |
| `ANALYZE_PRICE_SECURITY` | Price for `POST /v1/analyze/security` (suggested `0.002`) |
| `ANALYZE_PRICE_BUSINESS` | Price for `POST /v1/analyze/business` (suggested `0.003`) |
| `ANALYZE_PRICE_UX_ACCESSIBILITY` | Price for `POST /v1/analyze/ux-accessibility` (suggested `0.008`) |
| `ANALYZE_PRICE_SCREENSHOTS` | Price for `POST /v1/analyze/screenshots` (suggested `0.01`) |
| `ANALYZE_PRICE_PERFORMANCE` | Price for `POST /v1/analyze/performance` (suggested `0.015`) |
| `ANALYZE_PRICE_AI_SUMMARY` | Price for `POST /v1/analyze/ai-summary` (suggested `0.035`) |
| `ANALYZE_PRICE_STANDARD` | Price for `POST /v1/analyze/standard` (suggested `0.40`) |
| `ANALYZE_PRICE_FULL` | Price for `POST /v1/analyze/full` (suggested `0.80`) |

---

## Running Locally

1. Clone the repository and install dependencies:

   ```bash
   git clone <repository-url>
   cd sitelenz
   npm install
   ```

2. Copy `.env.example` to `.env` and fill in the required values (database, Redis, Cloudinary, Groq, and a testnet `PAY_TO` address at minimum):

   ```bash
   cp .env.example .env
   ```

3. Apply database migrations:

   ```bash
   npx prisma migrate dev
   ```

4. Start the API in watch mode:

   ```bash
   npm run start:dev
   ```

5. Open `http://localhost:3000/docs` for the interactive Swagger UI, or `http://localhost:3000/v1/analyze` for the plain-JSON endpoint catalog.

---

## Deployment

SiteLenz ships with a `Procfile` (`web: node dist/src/main.js`) for platforms like Railway or Render that build from a standard Node buildpack - run `npm run build` then deploy, with `npm run start:prod` as the local equivalent of the Procfile's command. All configuration is environment-driven, so moving from testnet to a live mainnet deployment only requires setting `NETWORK=mainnet` along with the corresponding `MAINNET_*` variables (node URL, facilitator URL, payout address, and USDC asset id); no code changes are needed to switch networks.

---

## History

SiteLenz was first built for the [Algorand Global x402 Challenge](https://algorand.co/global-x402-challenge) and has run in production on Algorand USDC since. The Concordium entry on this branch adds to it; it does not replace it.

---

## License

MIT
