# 07 - Open questions

## Decisions (all decided, 28 Nov 2026)

| ID | Decision | Decided |
|---|---|---|
| D1 | MCP shape (needed by P5) | **Option A:** a local stdio MCP package. A hosted paid MCP via `@x402/mcp` [C38] is not planned. |
| D2 | Testnet price asset and rate | **CCD, `CONCORDIUM_PRICE_UNITS_PER_USD=100000000`** (1 USD = 100 CCD). A test rate, not a market rate. |
| D3 | Where the registered card lives | **`testnet.sitelenz.online`** (`/.well-known/agent-card.json`). Production's card changes only at go-live. |
| D4 | Facilitator placement | **In-process** facilitator adapter [C36]. |
| D5 | Staging deploy method (needed by P3) | **A second compose service on the same VM**, set up as its own compose project, never inside `deploy/compose.yml` (see "Staging deployment" in `02-ARCHITECTURE.md`). |

Scope decision: **F5 is cut to payer recording only.** There is no P6 phase.

## Office hours, Tue 24 Nov 15:00 UTC (one at a time)

| ID | Question | Why |
|---|---|---|
| Q1 | SiteLenz is a paid website-analysis service that agents hire, with an AI summary endpoint and an MCP server. Does that count as "an agent you already run"? | [C6, C7] |
| Q2 | Is there an official Concordium testnet x402 facilitator, or are we expected to self-host? | [C29a] |
| Q3 | How do builders get test USDR (or any stablecoin PLT) on testnet? | [C26] |
| Q4 | Do judges expect a live A2A endpoint in the Agent Card, or is the card plus MCP enough? | [C51] |
| Q5 | What exactly must pass for `check_badge` to report a valid badge? | [C52] |

## Unverified items the agent resolves during build

| Claim | Resolved in |
|---|---|
| C46 exact submission of `build_register` output | P3 |
| C56 registration cost | P3 |
| C40 `canonicalize` under Jest | P4 (mock or adapter) |
| C78 GET probe on every controller | P1 (report only) |
| C79 TS resolves subpath exports | P1 |
| Wallet key export format vs `buildBasicAccountSigner` | P1 |
| Fastify / reverse proxy timeout vs about 10 s settlement | P2 |
| HTTP compression vs card hash | P3 |
