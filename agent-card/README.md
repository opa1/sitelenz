# SiteLenz Agent Card

Registered on the Concordium **testnet** Agent Registry on 1 Dec 2026.

| | |
|---|---|
| Registry | CIS-8004 `<12802,0>` |
| Token id | **1597** |
| Badge token address | `JyP9V3C49yuXdooQF4fSA` ([badge check](https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9V3C49yuXdooQF4fSA)) |
| Owner and agent wallet | `3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht` (Account A); the wallet was set to the owner by `register` |
| Registration | [`2bd20449334b83bb3ed2054ff08ab2ada6b66103aa6a9962cf5d31965f2b0a9f`](https://ccdexplorer.io/testnet/transaction/2bd20449334b83bb3ed2054ff08ab2ada6b66103aa6a9962cf5d31965f2b0a9f), fee 20.703323 CCD, 2459 energy |
| Current card | version 2, set by `set-uri` [`cb8cd47d9cc80911e3e11da7cae3fdd6a2557e42e1ffd50d548f1b1ef39cd5c4`](https://ccdexplorer.io/testnet/transaction/cb8cd47d9cc80911e3e11da7cae3fdd6a2557e42e1ffd50d548f1b1ef39cd5c4), fee 15.937465 CCD, 1905 energy |

## The two cards

| | Version 1 (pre-mint) | Version 2 |
|---|---|---|
| File | `sitelenz.agent-card.json` | `sitelenz.agent-card.v2.json` |
| Registered URL | `https://staging.sitelenz.online/.well-known/agent-card.json` (replaced by `set-uri`) | `https://staging.sitelenz.online/.well-known/agent-card.v2.json` |
| SHA-256 | `64f5097a02ef1d4d3182bff7f2a2517f692442b7f184efa669271392c0cf1797` | `8c2a8c9da064e1cc9f6afe47c81d92f1f1446596bcf4e82f5a7bfeb1bb27ca47` |
| Size | 6124 bytes | 6291 bytes |
| Badge | `tokenAddress` null | names token 1597 |
| On chain | replaced on 1 Dec 2026 | **yes, current** |
| Served | no longer (file kept as the record of the registration) | at both URLs above |

Both are UTF-8 with no trailing newline. With `CONCORDIUM_ENABLED=true` version 2 is served byte for byte at `/.well-known/agent-card.v2.json` (the on-chain URI) and at `/.well-known/agent-card.json` (where agents discover it); it is never generated at runtime. **Any change needs a new hash and another `setAgentURI` transaction.** Never reformat the files; `.gitattributes` stops line-ending conversion.

## Checks on version 2 (1 Dec 2026, after `set-uri`)
- `verify_agent_card`: `match: true`.
- `check_badge`: **`badge_valid: true`**, no issues; every check passed.
- `check_account_badges` for A: 1 agent, 1 valid.

## Checks after registration (1 Dec 2026, on version 1)
- `verify_agent_card`: `match: true`.
- `check_badge`: `badge_valid: false`, three errors, all on `tokenAddress` (missing, short form and CAIP-19 form). Every other check passed. Expected for a pre-mint card; version 2 supplies the field.
- `agent_of`: Active. `get_agent_wallet`: Account A.

## How it was built
```bash
node scripts/registry-mcp.mjs tools                 # registry-tools.json
node scripts/registry-mcp.mjs call contract_info    # contract-info.json
node scripts/registry-mcp.mjs call build_agent_card agent-card/build-input.json
```
The card file is the `agent_card_json` string of that last result, written unchanged; its SHA-256 equals the tool's `metadata_hash_hex`. `build-input.json` is the input: one skill per catalog endpoint, no prices.

`build-input.v2.json` is the same input with the version 2 URL and `token_id` 1597; its result is `sitelenz.agent-card.v2.json`.

`contract_info` confirmed the testnet registry `<12802,0>` and CIS-8 `<12801,0>`.

## Transactions
`scripts/registry-submit.mjs` signs with Account A. `registration.json` and `set-uri.json` record the two transactions; `computedHash` in the first is the wrong value the script first computed (ledger C100). No `setAgentWallet` was needed.
