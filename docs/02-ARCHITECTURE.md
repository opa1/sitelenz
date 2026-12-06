# 02 - Architecture

## Principles
- Additive, behind `CONCORDIUM_ENABLED` (default `false`). With it off, the app behaves exactly as today.
- Production: Algorand mainnet, Concordium off. Staging (`staging.sitelenz.online`, D3): Algorand testnet + Concordium testnet.
- No x402 upgrade. Add `@x402/concordium@2.24.0` to match the installed `@x402/core@2.24.0` [C30].
- All Concordium SDK use sits behind small adapter services, so Jest mocks them [C34].

## Accounts (testnet)

| Account | Role | Holds | Key in env |
|---|---|---|---|
| A, SiteLenz | Agent owner, `payTo`, signs RegisterData and registry updates | CCD for its own fees [C29b, C56] | `CONCORDIUM_SITELENZ_KEY` |
| B, Sponsor | `extra.feePayer`, signs as sponsor | CCD float for every payer's fee | `CONCORDIUM_SPONSOR_KEY` |
| C, Demo buyer | Pays SiteLenz in the demo and MCP tests | CCD for prices | never in the API; only in the MCP client's local env |

A and B must differ [C15]. Config validation enforces it.

## Staging deployment (built in P3)
Staging is a separate deployment on the production VM. It never touches the production service, env file, database or deploy workflow. It deploys on every push to `feat/concordium` (`.github/workflows/deploy-staging.yml`).

| Item | Rule |
|---|---|
| Compose | Its own compose project, file and directory (`/opt/apps/sitelenz-staging/`, files in `staging/`), with its own container name. Not a service in `deploy/compose.yml`, which the production workflow syncs to the server. `deploy/scripts/deploy.sh` is production only. |
| Database | Its own database, `sitelenz_staging_db`, in the shared Postgres; it exists before the first deploy. Its user has no rights on any other database. Migrations run with the staging env only. |
| Redis | Its own `REDIS_KEY_PREFIX`, different from production's. The queue connection is the app's only Redis connection and uses this prefix. |
| Port and routing | `127.0.0.1:3007`, confirmed free on the server first. DNS and a Caddy block for `staging.sitelenz.online`; reloading Caddy is the one manual step that touches shared infrastructure. |
| Env and secrets | Its own env file, `WEBHOOK_SECRET`, Groq API key and Cloudinary folder. Algorand testnet and Concordium testnet only. |
| Limits | 1 CPU and 2 GB by default in the staging compose file; production shares the same 2 CPUs (Chromium runs on the same VM). |
| Images | Built by the staging workflow for `linux/amd64` and `linux/arm64` (targets `production` and `migrator`) and pushed to `ghcr.io/opa1/sitelenz-staging-api` and `-migrator`, tagged `staging-<12-character sha>`. No `latest`, and no name production uses. |
| Deploy | `staging/deploy.sh`: pull both images, migrate, recreate, health check on port 3007, then write `image.env`. Production deploys run `docker image prune -af`, so do not run both at once. |
| Public URL | `PUBLIC_BASE_URL` set to the staging origin (default `https://api.sitelenz.online`, so production is unchanged). |

## Config keys (all optional unless `CONCORDIUM_ENABLED=true`)

| Key | Example / rule |
|---|---|
| `CONCORDIUM_ENABLED` | `false` |
| `CONCORDIUM_NETWORK` | `ccd:4221332d34e1694168c2a0c0b3fd0f27`; validation rejects anything else during the hackathon [C11] |
| `CONCORDIUM_GRPC_HOST` / `_PORT` / `_TLS` | `grpc.testnet.concordium.com` / `20000` / `true` [C12] |
| `CONCORDIUM_SITELENZ_ACCOUNT` / `_KEY` | Account A |
| `CONCORDIUM_SPONSOR_ACCOUNT` / `_KEY` | Account B; must not equal A |
| `CONCORDIUM_ASSET` | `CCD` (default) or a PLT symbol |
| `CONCORDIUM_PRICE_UNITS_PER_USD` | Atomic units of the asset per 1 USD, set by Daniel (D2; testnet `394000000`). Used to convert `ANALYZE_PRICE_*` |
| `CONCORDIUM_MIN_PRICE_USD` | Default `0`. The Concordium option charges `max(catalog price, this)` in USD; Algorand is unaffected |
| `CONCORDIUM_MAX_TIMEOUT_SECONDS` | Integer > 5, e.g. `60` [C20] |
| `CONCORDIUM_SPONSOR_MIN_BALANCE_CCD` | Warning threshold for `/health` |
| `CONCORDIUM_REGISTRY_MCP_URL` | `https://agent-registry-mcp.concordium.com/mcp` [C47] |
| `CONCORDIUM_REGISTRY_NETWORK` | `testnet` [C48] |
| `CONCORDIUM_AGENT_TOKEN_ID` | Set after registration (P3) |
| `CONCORDIUM_EXPLORER_BASE` | `https://ccdexplorer.io/testnet` [C64] |
| `IDENTITY_CACHE_TTL_SECONDS` | e.g. `600` |
| `RATE_LIMIT_VERIFIED_AGENT_PER_MIN` | e.g. `30` |

Key format: P1 confirms what the SDK signer expects (`buildBasicAccountSigner` takes a hex Ed25519 key per the README [C3]) and what the wallet export gives.

## Modules

```
src/concordium/
  concordium.module.ts          only wired when enabled
  concordium-client.adapter.ts  the ONLY file that imports @concordium/web-sdk (gRPC client, account info, RegisterData submit, balances)
  facilitator.adapter.ts        x402Facilitator + ExactConcordiumScheme (facilitator) with Account B signer, wrapped as a FacilitatorClient (async getSupported)
  registry.service.ts           JSON-RPC calls to the hosted registry MCP with network=testnet, cache, 429 handling
src/x402/                       existing; add Concordium server scheme + second facilitator client when enabled
src/proofs/
  report-hash.service.ts        RFC 8785 (canonicalize) + SHA-256
  anchor.processor.ts           BullMQ queue "report-anchor" (new queue; existing queues untouched)
  proofs.controller.ts          GET /v1/proofs/:analyzeJobId, POST /v1/proofs/verify
src/identity/
  caller-tier.service.ts        payer -> tier, cached
agent-card/
  sitelenz.agent-card.json      exact bytes returned by build_agent_card (plus any edits, then re-hashed)
  sitelenz.agent-card.v2.json   the card rebuilt with the token id
  README.md                     how the hashes were produced, token id, tx hashes
mcp-server/                     separate package, no imports from the Nest app: the local stdio server and the hosted keyless endpoint (D1)
scripts/concordium-smoke.cjs    plain-Node check that the real packages load and the gRPC node answers
```

## x402 wiring (F2)

1. `x402ResourceServer([goPlausibleClient, concordiumLocalClient])` [C35]. Register `ExactAvmScheme` as today and, when enabled, the Concordium server `ExactConcordiumScheme` on the testnet network.
2. `initialize()` fetches `/supported` from both. The local client returns kinds whose `extra.feePayer` is Account B [C14].
3. The guard builds requirements for both options with `buildPaymentRequirementsFromOptions` [C37]. Algorand option first, same fields as today. Concordium option: `price: { amount: <atomic>, asset: CCD_ASSET }`, `payTo: A`, `maxTimeoutSeconds` from config.
4. The guard keeps verify > (payer identity lookup, F5) > settle. Store `payer` from verify/settle [C21].
5. Settlement waits for finality (about 10 s, up to 60 s) [C19]. P2 checks Fastify and proxy timeouts.

Order of options and whether the Algorand 402 body changes at all must be checked against a saved baseline (P1 captures it).

## Data (additive, nullable) on `AnalyzeJob`
`paymentNetwork`, `payerAccount`, `paymentTxHash`, `payerIdentityProvider` (also on `concordium_payments`), `reportHash`, `anchorTxHash`, `anchorStatus` (`pending|anchored|failed|skipped`), `anchoredAt`. No changes to existing columns. Old rows stay null.

## Flows

### Paying on Concordium: unconfirmed settlements
Settlement waits up to 60 s for finality, so a payment can succeed after the request has given up.
1. Before a transaction is submitted, its hash is computed locally and stored in `concordium_payments` with the accepted offer, endpoint, URL and webhook URL. If it cannot be stored, it is not submitted.
2. Confirmed in time: the job is created through the same exactly-once path as step 4, and the buyer gets 200.
3. Not confirmed (timeout, lost connection, failed job creation): the buyer gets **202** with the transaction hash, `statusUrl`, a `statusToken` and `jobStatusUrl`, never a 402, so a client does not pay again. The token is 32 random bytes; only its SHA-256 is stored (`statusTokenHash`). Only the request that recorded the payment gets it: a repeat of the same signed transaction gets neither the token nor the job id. A crash leaves the same stored record.
4. The reconciler runs at startup and every 30 s. For each pending payment it reads the transaction by hash: finalized and matching the offer (sender, recipient, amount) creates the job **once** per hash (conditional claim and job insert in one database transaction); a failed or different transaction, or a hash still unknown 120 s after its expiry, marks it failed. An unreachable node never fails a payment.
5. Status routes. Transaction hashes are public on chain, so a hash alone never leads to a job id:
   - `GET /v1/payments/concordium/:txHash` returns only `{ status }`: `pending`, `completed` or `failed`.
   - `GET /v1/payments/concordium/:txHash/job` with header `X-Status-Token` returns `status`, `analyzeJobId` and `failureReason`. A missing or wrong token answers the same 404 as an unknown hash.
   - A buyer who never receives the 202 (connection lost) has no token and cannot fetch the job id; a `webhookUrl` still delivers the result.

Only CCD offers are reconciled; a token offer stays pending and is logged. The settlement lock and the schedule assume one API instance.

### Anchoring (F3)
1. `completeJob` runs as today. After it commits, if enabled, the job is marked `pending` and queued on `report-anchor` under its id, in the background: never inside the completion write, never awaited, never able to fail or delay the job. If queueing fails the anchor is `failed`.
2. Processor (one at a time, because the transactions share A's nonce): load the stored result, canonical hash, build the payload, assert `< 256` bytes [C59], RegisterData from A, save the tx hash, wait for finalization, mark `anchored`. 8 attempts with doubling backoff from 30 s; after the last, `failed`. A retry waits for the transaction already sent, and sends again only if it was rejected or is still unknown 12 minutes later (past its 10 minute expiry). A crash between sending and saving can anchor the same hash twice: one extra fee, no harm. A failed anchor can be queued again in code (`ReportsService.enqueue`); there is no public route, since every anchor costs A a fee.

### Discovery outputs
`llms.txt`, `agent.json`, `ai-plugin.json`, `mcp.json`, `/.well-known/x402` and `GET /v1/analyze` take every price from the configured `ANALYZE_PRICE_*` values (`src/discovery/discovery-content.ts`), so none can drift. With Concordium on, each of the first four also carries a Concordium section (network, CCD option and CCD prices, agent token, registry, Agent Card URL, MCP URL, proof routes); with it off the output has no Concordium text. Tests fail if an advertised price differs from the configured one, if the flag-off outputs mention Concordium, or if they differ from `docs/baseline/pre-p1` other than in prices.

The OpenAPI document (`/docs-json`) takes its prices the same way: after it is built, `applyConfiguredPrices` (`src/common/openapi-prices.ts`) replaces every dollar amount under an endpoint's paths with that endpoint's configured price, so the decorators' example prices cannot be advertised. The 402's resource-level merchant listing names `concordium` beside `algorand` when Concordium is on, and is unchanged when it is off.

The Concordium offer's `extra` carries what its amount is worked out from, additively: `priceUsd` (the USD price used, after any floor), `unitsPerUsd`, and `configuredPriceUsd` only when a floor raised the price; amount = `priceUsd` x `unitsPerUsd`, rounded up to a whole unit. The catalog (`GET /v1/analyze`) gives the same under each entry's `concordium` key when the flag is on. The Algorand offer is not touched.

### Verification
The report is compared with the anchor first, and the answer follows from that order:
1. Recompute the hash (stored result, or the submitted body without its `proof` block).
2. **Compare it with what was anchored.** The anchored hash is the transaction's payload once it is in a block, and before that the hash SiteLenz recorded when it sent the transaction. A difference is always `report_hash_mismatch` (`invalid`), whatever the state of the anchor.
3. No anchor for this content (`not_anchored`; also a failed anchoring, reason `anchor_failed`).
4. An anchor exists but is not final: `pending`, with the transaction hash and `retryAfterSeconds`. `valid` is `null`, never `false`. A job whose anchor is still queued is `pending` with no hash.
5. Final, from sender A, and the agent `CONCORDIUM_AGENT_TOKEN_ID` is Active and owned by A (registry `agent_of`, cached 60 s): `valid`, with the transaction and block. A node or registry that cannot be reached is never a pass (`unavailable`, `valid: null`, or `invalid` for the agent).

Answer: `{ status, valid, reasons[], reportHash, anchorTxHash, blockHash, explorerUrl, retryAfterSeconds?, agent }`, with `status` one of `valid`, `invalid`, `pending`, `not_anchored`, `unavailable`. `GET /v1/proofs/:analyzeJobId` checks the stored report against the anchor recorded with the job. `POST /v1/proofs/verify` takes the report itself, exactly as the result route returned it; its proof block names the anchor, and without one an anchor SiteLenz recorded for exactly that content is used. Both routes are free and exist only with the flag on.

Reasons: `report_hash_mismatch`, `not_anchored`, `anchor_failed`, `job_not_completed`, `anchor_queued`, `anchor_not_final`, `anchor_not_visible_yet`, `node_unavailable`, `not_a_report`, `no_anchor_transaction_in_proof`, `report_cannot_be_hashed`, `anchor_transaction_not_found`, `not_a_data_registration`, `not_a_sitelenz_anchor`, `wrong_sender`, `agent_not_configured`, `agent_check_unavailable`, `agent_not_owned_by_sender`, `agent_not_active`.

Verification checks the chain and the agent **as they are now**: if the agent is revoked, earlier reports stop verifying.

**Identical reports share one anchor.** A cached result gives the same report again, so the same hash. Before it sends a transaction, the anchor processor looks for another job with that hash whose anchor is pending or final; if there is one it links the job to that transaction (waiting for it if it is still pending) and sends nothing. The proof block's `anchoredAt` is the first anchor's time. Several jobs may therefore hold one `anchorTxHash`; the column is not unique, so no schema change was needed beyond two indexes for the lookups. The one anchor worker runs one job at a time, so two identical reports cannot both miss each other.

### Anchor payload (public)
`sitelenz:v1:<sha256hex>`: 12 + 64 = 76 bytes. No job id, because the job id unlocks the result and anything on chain is public. Only the proof block links a report to its anchor transaction. A valid proof shows that SiteLenz anchored exactly this content; it does not name a job (composite results contain their `analyzeJobId`, so their hash covers it; two byte-identical results share one hash).

### Canonical hashing rule (public)
SHA-256 over RFC 8785 canonical JSON of exactly the `result` object from `GET .../:id/result`, without the `proof` block. Hex lowercase. That object includes `payerIdentity` for a Concordium payment, so the statement is anchored too.

### Agent Card serving
With `CONCORDIUM_ENABLED=true`, `GET /.well-known/agent-card.json` reads the registered card, `agent-card/sitelenz.agent-card.v2.json`, once at boot as a Buffer and sends it unchanged, with `content-type: application/json` and `cache-control: no-transform`. The bytes are never re-serialized (the file is parsed once, only to check its `url`). The boot stops if the file is missing, or if the origin of the card's `url` differs from the origin of `PUBLIC_BASE_URL`; so enabling Concordium on a deployment needs a card built for its origin. With the flag off the generated discovery document is served, as before; `/.well-known/agent.json` is unchanged either way.

The registered agent's URI is the **version 2 URL**: `GET /.well-known/agent-card.v2.json` serves the same file the same way, only with the flag on (the route does not exist otherwise). It moved there on 1 Dec 2026 with one `setAgentURI` transaction, so verification never saw a mismatch; the original URL serves the same bytes because agents discover the card there. The first card's file stays in the repository and is no longer served.

Nothing compresses the response: the app has no compression plugin and the staging Caddy block has no `encode` (both tested). How the verifier treats a compressed response is UNVERIFIED, so P3 must still confirm `verify_agent_card` returns `match: true` against the live URL, and step 9 of `staging/README.md` checks the proxy.

The card bytes must never be line-ending converted (`.gitattributes` marks `agent-card/**` as `-text`), because verification hashes the served bytes and a single LF/CRLF change breaks the match.

## Testing approach
- Unit tests mock the adapters (`jest.mock`) [C34].
- `concordium-client.adapter.ts` and `facilitator.adapter.ts` MUST ALWAYS be mocked in Jest, with a `jest.mock` factory. Their lazy `import()` fails under Jest without `--experimental-vm-modules` (`ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`, reproduced 2026-11-26 on Jest 30.4.1). We do not enable that flag.
- `scripts/concordium-smoke.cjs` runs under plain Node 22 and inside the `node:24` image: loads the packages, queries the testnet node, prints balances of A and B (never keys).
- Live testnet checks are manual steps listed in `06-TESTING.md`.
