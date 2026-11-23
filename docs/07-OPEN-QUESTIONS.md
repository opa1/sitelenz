# 07 - Open questions

## Decisions for Daniel (needed before P1 runs, except where noted)

| ID | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | MCP shape (needed by P5) | A: local stdio package. B: hosted paid MCP via `@x402/mcp` [C38]. | A first. Works in today's clients. B as stretch, which also gives the card a real MCP entry. |
| D2 | Testnet price asset and rate | CCD with a fixed `CONCORDIUM_PRICE_UNITS_PER_USD`; or USDR if Q3 gives a way to get test USDR | CCD. Pick a rate so the cheapest call costs a round number of CCD and Account C's faucet balance covers the demo. |
| D3 | Where the registered card lives | `testnet.sitelenz.online/.well-known/agent-card.json` (staging) and keep production's `agent-card.json` as is; or replace production's too | Staging only during the hackathon. Production card changes at go-live. |
| D4 | Facilitator placement | In-process adapter [C36]; or separate service like the Concordium sponsor tutorial | In-process. Fewer moving parts. Same trust boundary as Account A's key. |
| D5 | Staging deploy method (needed by P3) | Second compose service on the same VM, new port, new subdomain; or another host | Second service on the VM, separate env file, separate DB schema or database. Agent prepares, Daniel applies. |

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
