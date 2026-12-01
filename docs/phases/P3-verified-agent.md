# P3 - Verified agent + staging (1 to 2 Dec) - F1

Prerequisite: P2 approved, D3 and D5 decided.

## Steps

1. **Staging plan (agent prepares, Daniel applies) [D5].** A second service on the VM for `staging.sitelenz.online`, fully separate from production. Follow "Staging deployment" in `02-ARCHITECTURE.md`:
   - its own compose project in its own directory. **Not** a new service in `deploy/compose.yml` (the production workflow copies that file to the server);
   - its own database, `sitelenz_staging_db`, in the shared Postgres (it exists before the first deploy). Not a schema in the production database;
   - its own `REDIS_KEY_PREFIX`, port 3007 (**confirm it is free on the server before using it**), env file (Algorand testnet + Concordium testnet + flag on), `WEBHOOK_SECRET`, Groq API key, Cloudinary folder, and CPU and memory limits;
   - images built by `.github/workflows/deploy-staging.yml` and deployed by `staging/deploy.sh` on a push to `feat/concordium`;
   - DNS record and Caddy block for the subdomain.

   Must not touch the production service, its env, its DB or its deploy workflow. The plan and the exact commands are in `staging/README.md`. **[HUMAN]** Daniel does the one-time server setup and approves each push.

   1a. **Settings staging needs (code, do first).**
   - `PUBLIC_BASE_URL`, default `https://api.sitelenz.online`, replacing the hard-coded value at `src/discovery/discovery.controller.ts:6` and `src/main.ts:66`.
   - A Cloudinary folder setting, default `sitelenz`, replacing the hard-coded prefix at `src/storage/cloudinary.service.ts:28`.
   - With the defaults, production output must be byte-identical. Prove it: compare the discovery responses with `docs/baseline/pre-p1/` (only the `Date` header and the `/health` `timestamp` may differ). The OpenAPI document (`/docs-json`) has no baseline yet: capture it from the unchanged code **before** editing, then compare.
   - The Dockerfile production stage copies only `dist/` and `public/`. Add `agent-card/` to it, or step 5 cannot serve the card.
2. **Registry service.** In `registry.service.ts`: JSON-RPC client for the hosted MCP [C47] with `network: "testnet"` on every call [C48]. First call `tools/list` and save the input schemas of `build_agent_card`, `build_register`, `build_set_agent_uri`, `build_set_agent_wallet`, `set_agent_wallet_canonical_bytes`, `verify_agent_card`, `check_badge`, `check_account_badges`, `agent_of`, `is_active`, `get_agent_wallet`, `contract_info` to `agent-card/registry-tools.json`. Use those schemas, not guesses. Handle 429 with `Retry-After`.
3. **Confirm contracts.** `contract_info` on testnet must return `<12802,0>` and `<12801,0>` [C49]. Stop if not.
4. **Build the card.** Call `build_agent_card` with: name, description, one skill per catalog endpoint, owner = A, URL = `https://staging.sitelenz.online/.well-known/agent-card.json` (per D3). `services`: only real endpoints (HTTP API base, docs; MCP only if D1 = B and it exists) [C51]. Save the returned bytes exactly to `agent-card/sitelenz.agent-card.json`. If you edit anything, recompute SHA-256 of the file bytes. The card built before registration has no token id (`agent-card/README.md`).
5. **Serve it.** Staging serves that file byte for byte (see `02-ARCHITECTURE.md`). Production behaviour stays as today when the flag is off. Add a test: served bytes hash equals file hash.
6. **Register [HUMAN with agent] [C45, C46].** Call `build_register` (`agent_uri`, `metadata_hash_hex`, sender A). It returns `{ hex, schema_json }`. Research how to submit it: from the web-sdk, a contract update to the registry contract with that parameter; confirm the entrypoint name and energy from `contract_info` / the schema. Write `scripts/registry-submit.mjs` that signs with A's key from local env and submits. Daniel runs it. Record tx hash and `token_id`. Set `CONCORDIUM_AGENT_TOKEN_ID`. Then rebuild the card with the token id, redeploy it, and pin the new hash with `build_set_agent_uri` (a second transaction).
7. **agentWallet [C53].** `set_agent_wallet_canonical_bytes` then `build_set_agent_wallet` to set A as the payment wallet. Submit the same way. Confirm with `get_agent_wallet`.
8. **Verify.** `verify_agent_card` returns `match: true` against the live staging URL [C43]. If not, check compression and headers first. Then `check_badge`; fix what it reports [C52].
As done (1 Dec 2026): registered as token 1597; the rebuilt card is served at `/.well-known/agent-card.v2.json` and `set-uri` moves the agent there; step 7 is not needed (`register` set the wallet to A). **Done 1 Dec 2026:** `set-uri` final, `verify_agent_card` matches and the badge is valid; the original URL then serves the version 2 bytes.

9. **Record.** `agent-card/README.md`: token id, tx hashes with explorer links, card hash, how it was built, what `check_badge` returned, measured fees [C56].

## Done when
`06-TESTING.md` P3 passes.
