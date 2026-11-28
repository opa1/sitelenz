# 07 - Open questions

## Decisions (all decided, 28 Nov 2026)

| ID | Decision | Decided |
|---|---|---|
| D1 | MCP shape (needed by P5) | **Option A:** a local stdio MCP package. A hosted paid MCP via `@x402/mcp` [C38] is not planned. |
| D2 | Testnet price asset and rate | **CCD, `CONCORDIUM_PRICE_UNITS_PER_USD=394000000`** (1 USD = 394 CCD), close to the chain exchange rate on 28 Nov 2026 [C90]. Replaced the first value, `100000000`, the same day. A fixed setting. |
| D3 | Where the registered card lives | **`staging.sitelenz.online`** (`/.well-known/agent-card.json`). Production's card changes only at go-live. Changed the same day from the first host name; DNS is created and resolves to the VM [C91]. |
| D4 | Facilitator placement | **In-process** facilitator adapter [C36]. |
| D5 | Staging deploy method (needed by P3) | **A second compose service on the same VM**, set up as its own compose project, never inside `deploy/compose.yml` (see "Staging deployment" in `02-ARCHITECTURE.md`). |

Scope decision: **F5 is cut to payer recording only.** There is no P6 phase.

## Main hotfix needed, after hackathon approval

**Charge-then-refuse on `main` (live production, Algorand).** Found 28 Nov 2026 by reading the code; not fixed on `main`.
- A paid `POST` whose body the route rejects (for example a non-`https` `webhookUrl`) is settled first, then answered 400.
- A paid `GET` on a probe route is settled, then answered 404.

In both cases the caller is charged and gets no job. Fixed on `feat/concordium` only, in commit `bfc9a3f` (verify, then validate route and body, then settle). A hotfix needs that order change in `src/x402/x402.guard.ts`, the shared `src/common/pipes/validation-pipe.ts` and its use in `src/main.ts`, with the regression tests, without the Concordium code. Needs Daniel's approval; nothing goes to `main` before then.

## Privacy: results are readable by anyone who has the job id (decision needed)

Checked 28 Nov 2026. Behaviour not changed; Daniel decides.

- **On `main` today:** `GET /v1/analyze/{name}/{id}` and `.../{id}/result` need no payment, key or other proof; only the global rate limit applies. `POST .../{id}/retry` is also free for a failed job. The job id is the only secret. It is a random ULID returned to the payer, and `main` has no route that lists job ids. The result route does not check that `{name}` matches the job's endpoint.
- **On `feat/concordium`:** `GET /v1/payments/concordium/{txHash}` returns the job id for a payment. Transaction hashes are public: anyone watching account A on the explorer can list every payment to SiteLenz. So **every Concordium-paid result is effectively public** to anyone who sees the transaction. Reproduced locally: transaction hash to job id to full result, with no credentials. Algorand payments are not exposed this way.
- **Planned for P4:** the anchor payload `sitelenz:v1:<jobId>:<hash>` (C60) writes the job id on chain, which exposes it again even without the status route.

Options, none applied: accept it and say so to buyers; require the status route to prove control of the paying account (a signed message); drop the job id from the status route and from the anchor payload; or protect the result routes with a per-job secret.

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
