# P3 - Verified agent + staging (27 to 29 Nov) - F1

Prerequisite: P2 approved, D3 and D5 decided.

## Steps

1. **Staging plan (agent prepares, Daniel applies) [D5].** A second compose service on the VM for `testnet.sitelenz.online`: own env file (Algorand testnet + Concordium testnet + flag on), own database or schema, own Redis DB index or prefix, own port. Must not touch the production service, its env, its DB or its deploy workflow. Write the plan and the exact commands. **[HUMAN]** Daniel reviews and runs them.
2. **Registry service.** In `registry.service.ts`: JSON-RPC client for the hosted MCP [C47] with `network: "testnet"` on every call [C48]. First call `tools/list` and save the input schemas of `build_agent_card`, `build_register`, `build_set_agent_uri`, `build_set_agent_wallet`, `set_agent_wallet_canonical_bytes`, `verify_agent_card`, `check_badge`, `check_account_badges`, `agent_of`, `is_active`, `get_agent_wallet`, `contract_info` to `agent-card/registry-tools.json`. Use those schemas, not guesses. Handle 429 with `Retry-After`.
3. **Confirm contracts.** `contract_info` on testnet must return `<12802,0>` and `<12801,0>` [C49]. Stop if not.
4. **Build the card.** Call `build_agent_card` with: name, description, one skill per catalog endpoint, owner = A, URL = `https://testnet.sitelenz.online/.well-known/agent-card.json` (per D3). `services`: only real endpoints (HTTP API base, docs; MCP only if D1 = B and it exists) [C51]. Save the returned bytes exactly to `agent-card/sitelenz.agent-card.json`. If you edit anything, recompute SHA-256 of the file bytes.
5. **Serve it.** Staging serves that file byte for byte (see `02-ARCHITECTURE.md`). Production behaviour stays as today when the flag is off. Add a test: served bytes hash equals file hash.
6. **Register [HUMAN with agent] [C45, C46].** Call `build_register` (`agent_uri`, `metadata_hash_hex`, sender A). It returns `{ hex, schema_json }`. Research how to submit it: from the web-sdk, a contract update to the registry contract with that parameter; confirm the entrypoint name and energy from `contract_info` / the schema. Write `scripts/registry-submit.mjs` that signs with A's key from local env and submits. Daniel runs it. Record tx hash and `token_id`. Set `CONCORDIUM_AGENT_TOKEN_ID`.
7. **agentWallet [C53].** `set_agent_wallet_canonical_bytes` then `build_set_agent_wallet` to set A as the payment wallet. Submit the same way. Confirm with `get_agent_wallet`.
8. **Verify.** `verify_agent_card` returns `match: true` against the live staging URL [C43]. If not, check compression and headers first. Then `check_badge`; fix what it reports [C52].
9. **Record.** `agent-card/README.md`: token id, tx hashes with explorer links, card hash, how it was built, what `check_badge` returned, measured fees [C56].

## Done when
`06-TESTING.md` P3 passes.
