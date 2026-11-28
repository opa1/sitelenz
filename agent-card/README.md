# SiteLenz Agent Card

`sitelenz.agent-card.json` is the card to register on the Concordium testnet agent registry. With `CONCORDIUM_ENABLED=true` it is served byte for byte at `/.well-known/agent-card.json`; it is never generated at runtime. **Any change needs a new hash and a `build_set_agent_uri` transaction.** Never reformat it; `.gitattributes` stops line-ending conversion.

| | |
|---|---|
| Agent URI | `https://staging.sitelenz.online/.well-known/agent-card.json` |
| SHA-256 | `64f5097a02ef1d4d3182bff7f2a2517f692442b7f184efa669271392c0cf1797` |
| Size | 6124 bytes, UTF-8, no trailing newline |
| Owner and agent wallet | `3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht` (Account A) |
| Built | 28 Nov 2026, `build_agent_card`, network `testnet` |
| Registered | **Not yet.** No token id, no transaction |

## How it was built
```bash
node scripts/registry-mcp.mjs tools                 # registry-tools.json
node scripts/registry-mcp.mjs call contract_info    # contract-info.json
node scripts/registry-mcp.mjs call build_agent_card agent-card/build-input.json
```
The card file is the `agent_card_json` string of that last result, written unchanged; its SHA-256 equals the tool's `metadata_hash_hex`. `build-input.json` is the input: one skill per catalog endpoint, no prices.

`contract_info` confirmed the testnet registry `<12802,0>` and CIS-8 `<12801,0>`.

## This is the pre-mint card
`tokenAddress` is null. The tool says: after the register transaction is final, build the card again with the token id, serve the new bytes and pin the new hash with `build_set_agent_uri`. So registration takes at least two transactions, and the hash above will change.
