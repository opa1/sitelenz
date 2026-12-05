# 07 - Open questions

## Decisions (all decided, 28 Nov 2026)

| ID | Decision | Decided |
|---|---|---|
| D1 | MCP shape (needed by P5) | **Both, decided and built.** (1) A local stdio MCP package (`mcp-server/`) that holds the buyer key, checks the seller's badge, applies spend caps and pays. (2) A hosted, keyless MCP endpoint on Vercel (`mcp-server/api/mcp.ts`, `mcp-staging.sitelenz.online/mcp`): free tools work directly, and paid tools return the CCD offer to an unsigned caller and accept the buyer's signed payment in `_meta["x402/payment"]` from an external x402 signer. The hosted one does not use `@x402/mcp` [C38] and has no wallet or checkout. |
| D2 | Testnet price asset and rate | **CCD, `CONCORDIUM_PRICE_UNITS_PER_USD=394000000`** (1 USD = 394 CCD), close to the chain exchange rate on 28 Nov 2026 [C90]. Replaced the first value, `100000000`, the same day. A fixed setting. |
| D3 | Where the registered card lives | **`staging.sitelenz.online`** (`/.well-known/agent-card.json`). Production's card changes only at go-live. Changed the same day from the first host name; DNS is created and resolves to the VM [C91]. |
| D4 | Facilitator placement | **In-process** facilitator adapter [C36]. |
| D5 | Staging deploy method (needed by P3) | **A second compose service on the same VM**, set up as its own compose project, never inside `deploy/compose.yml` (see "Staging deployment" in `02-ARCHITECTURE.md`). |

Scope decision: **F5 is cut to payer recording only.** There is no P6 phase.

Changed 1 Dec 2026: a slim F5 is **restored** (payer identity provider, shown in the result; see `01-PRD.md`). Tiers and per-payer limits stay cut.

## Main hotfix needed, after hackathon approval

**Charge-then-refuse on `main` (live production, Algorand).** Found 28 Nov 2026 by reading the code; not fixed on `main`.
- A paid `POST` whose body the route rejects (for example a non-`https` `webhookUrl`) is settled first, then answered 400.
- A paid `GET` on a probe route is settled, then answered 404.

In both cases the caller is charged and gets no job. Fixed on `feat/concordium` only, in commit `bfc9a3f` (verify, then validate route and body, then settle). A hotfix needs that order change in `src/x402/x402.guard.ts`, the shared `src/common/pipes/validation-pipe.ts` and its use in `src/main.ts`, with the regression tests, without the Concordium code. Needs Daniel's approval; nothing goes to `main` before then.

## Decided: pricing (28 Nov 2026)
- Testnet rate `CONCORDIUM_PRICE_UNITS_PER_USD=394000000` (D2).
- **No price floor during the hackathon**; the same USD price on both networks. `CONCORDIUM_MIN_PRICE_USD` (default 0) exists for later: Concordium price = max(catalog price, floor). Consequence accepted: 7 of 10 catalog prices do not cover a sponsored transfer plus an anchor [C90].
- Go-live: a mainnet floor of about USD 0.02 and batched anchoring (not built). See `05-ROADMAP.md`.

## Decided: privacy of paid results (28 Nov 2026)
The problem found: `GET /v1/analyze/{name}/{id}` and `.../result` need no proof, so the job id is the only secret; the Concordium status route turned a public transaction hash into the job id.

Decided and done:
- `GET /v1/payments/concordium/{txHash}` returns only the status.
- A 202 answer carries a random status token (only its hash is stored); `.../{txHash}/job` with `X-Status-Token` returns the job id. A repeat of the same signed transaction gets neither.
- The P4 anchor payload drops the job id: `sitelenz:v1:<sha256hex>`.

Unchanged:
- The free result routes (same as `main`). Job ids are unguessable [C92]; anyone given one can read the result. `POST .../{id}/retry` is free for a failed job, and the result route does not check that `{name}` matches the job.

### Known limitation: a lost 202 (accepted for the hackathon)
A buyer who loses the connection before the 202 arrives has no status token and **cannot recover the job id, except through a webhook**: if the request carried a `webhookUrl`, the completion notice reaches it. The payment is still honoured (the reconciler creates and runs the job), and the public status route still shows `completed`. Repeating the same payment returns neither the job id nor a new token.

Post-hackathon option, not built: a payer-signed status lookup, where the buyer proves control of the paying account by signing a challenge and gets the job id for its own payment.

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
