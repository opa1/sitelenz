# SiteLenz Agent Card

Registered on the Concordium **testnet** Agent Registry on 1 Dec 2026.

| | |
|---|---|
| Registry | CIS-8004 `<12802,0>` |
| Token id | **1597** |
| Badge token address | `JyP9V3C49yuXdooQF4fSA` ([badge check](https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9V3C49yuXdooQF4fSA)) |
| Owner and agent wallet | `3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht` (Account A); the wallet was set to the owner by `register` |
| Registration | [`2bd20449334b83bb3ed2054ff08ab2ada6b66103aa6a9962cf5d31965f2b0a9f`](https://ccdexplorer.io/testnet/transaction/2bd20449334b83bb3ed2054ff08ab2ada6b66103aa6a9962cf5d31965f2b0a9f), fee 20.703323 CCD, 2459 energy |

## The two cards

| | Version 1 (pre-mint) | Version 2 |
|---|---|---|
| File | `sitelenz.agent-card.json` | `sitelenz.agent-card.v2.json` |
| URL | `https://staging.sitelenz.online/.well-known/agent-card.json` | `https://staging.sitelenz.online/.well-known/agent-card.v2.json` |
| SHA-256 | `64f5097a02ef1d4d3182bff7f2a2517f692442b7f184efa669271392c0cf1797` | `8c2a8c9da064e1cc9f6afe47c81d92f1f1446596bcf4e82f5a7bfeb1bb27ca47` |
| Size | 6124 bytes | 6291 bytes |
| Badge | `tokenAddress` null | names token 1597 |
| On chain | **yes, current** | not yet: needs `set-uri` |

Both are UTF-8 with no trailing newline, served byte for byte with `CONCORDIUM_ENABLED=true`, never generated at runtime. Never reformat them; `.gitattributes` stops line-ending conversion.

Order from here: deploy so both URLs are live; `registry-submit.mjs set-uri --send`; verify; then, in a second push, serve version 2 at the original URL as well. **The original URL must keep serving version 1 until `set-uri` is final.**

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
`scripts/registry-submit.mjs` signs with Account A. `registration.json` records the registration; its `computedHash` is the wrong value the script first computed (ledger C100).
