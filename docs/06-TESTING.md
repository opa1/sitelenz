# 06 - Testing and acceptance

Every phase: `npx tsc --noEmit`, lint (no new errors), `npm run build`, `npm test` (all 70 existing tests plus new ones pass).

## Live payments and discovery (applies to every phase)
- **Never run a live Algorand payment against `localhost` (or any non-public origin) with discovery enabled.** Every 402 carries the `bazaar` and `x402-merchant` extensions, and the GoPlausible facilitator catalogs resources from payment flows into a public list. There is **no setting that turns discovery off today** (`x402.guard.ts` always attaches them), so in practice: run Algorand live checks only against a deployed origin meant to be public, until such a switch exists.
- **No Algorand payments on staging (`staging.sitelenz.online`). Staging takes Concordium payments only.** Staging still offers the Algorand option in its 402 (the same code as production), so this is a rule for whoever tests: do not pay it.
- Concordium payments are settled by the in-process facilitator and never reach that catalog, so local live checks are allowed.
- Checked 28 Nov 2026, after one local Algorand payment (P2 step 12): no `localhost` or `127.0.0.1` entry among the 2807 catalog resources.
- `CONCORDIUM_FINALIZATION_TIMEOUT_MS` is a test-only override to force the unconfirmed (202) path on testnet. Set it for a single process, never in an env file.

## P1
- With the flag off: 402 bodies for every paid endpoint saved to `docs/baseline/402-*.json` before any change, and identical after P1.
- `node scripts/concordium-smoke.cjs` passes on local Node and inside the `node:24` image: packages load, testnet node answers, balances of A and B print (no keys).
- Config validation: app boots with flag off and no Concordium keys; fails clearly with flag on and a missing key; fails when A equals B; fails on a mainnet network ID.
- `npm ls @x402/core` shows exactly one version, 2.24.0.

## P2
- Flag off: baseline 402 bodies identical.
- Flag on: 402 lists the Algorand option (same fields as baseline) plus a Concordium option with `network` testnet, `asset` `CCD`, `payTo` A, `extra.feePayer` B, integer `maxTimeoutSeconds` > 5.
- Unit tests (adapters mocked): guard routes Concordium payload to the local facilitator; refused verify never settles; payer stored.
- Live [HUMAN with agent]: Account C pays one light, one heavy, one composite endpoint. Each: job created, tx finalized, CCDExplorer link opens, payer shows C, C's balance dropped by the price only, B's dropped by the fee.
- Live: one Algorand testnet payment on the same build still works.
- Negative: tampered amount, wrong `payTo`, expired tx, sponsor other than B all rejected with the package's error codes [S3].

## P3
- `sha256(served bytes) == sha256(agent-card/sitelenz.agent-card.json) == on-chain metadata_hash` (CI test for the first equality; manual for the chain).
- `verify_agent_card(token_id, network testnet)` returns `match: true`.
- `check_badge` result recorded; every reported issue fixed or explained.
- `get_agent_wallet` returns A.

## P4
- Completed job gets `anchorStatus=anchored` and a tx hash within a few minutes.
- `GET /v1/proofs/:id` returns `valid: true`; editing one field in a submitted report gives `valid: false` with a reason.
- Kill the gRPC connection (mock): analysis still completes; anchor ends `failed` and can be retried.
- Payload length assertion covered by a unit test.
- `npm run build && node scripts/verify-report-e2e.cjs` runs `verify_report` end to end with the chain mocked: the hosted MCP server's tool against the compiled verification code behind real HTTP routes. It shows `valid` when final, `pending` (never `valid: false`) while the anchor is not final after waiting 20 s, `valid` as soon as the anchor becomes final during the wait, and `report_hash_mismatch` at once for a changed report.
- Jest covers: valid, tampered while pending and while final, matching pending and final, not anchored, failed anchor, wrong sender, inactive agent, node down, and a repeated hash reusing the first anchor without a new transaction (mocked adapter and registry). The MCP package tests the wait-and-retry of `verify_report` and the job id in paid results. The live checks above need a running API with a database and Redis.

## P5
- MCP Inspector lists all tools with schemas.
- Claude Desktop: analysis paid on Concordium testnet, report returned, `verify_report` true.
- Spend cap: a call above the cap is refused without paying.
- Key never appears in logs or tool output (grep the logs).

## Payer identity (slim F5)
- A Concordium-paid result carries `payerIdentity` naming the provider; an Algorand-paid one does not.
- Mocked node failure or timeout: the payment settles and the provider is `unknown`.

## P6
- Badge-holding account gets `verified_agent` and the higher limit; plain account gets `identity_backed`; Algorand gets `other`.
- Registry MCP timeout falls back to `identity_backed` without delaying settlement beyond the timeout.

## P7
- All discovery files mention Concordium correctly; prices match the catalog.
- Fresh-clone run of the README quickstart on testnet works.
- Video under 3:00.
