# 05 - Roadmap

Today: Mon 23 Nov 2026. Target submission: Tue 8 Dec. Hard deadline: Wed 9 Dec 23:59 UTC [C1].

| Phase | Dates | Delivers | Feature |
|---|---|---|---|
| P0 Audit | done | Codebase map, baseline | - |
| P1 Foundation | 23 to 24 Nov | Pack commit, lint fix, deps, config, adapters skeleton, smoke script, baseline 402 bodies, accounts funded [HUMAN] | - |
| Office hours | Tue 24 Nov 15:00 UTC | Answers to Q1 to Q5 | - |
| P2 Concordium payments | 28 to 30 Nov | In-process facilitator, dual-network 402, payer recorded, sponsor balance in `/health` | F2 |
| P3 Verified agent + staging | 1 to 2 Dec | Staging live [HUMAN], card file served, agent registered [HUMAN], agentWallet, badge | F1 |
| P4 Provable reports | 3 to 4 Dec | Hashing, anchor queue, proof block, verify endpoints | F3 |
| P5 MCP server | 5 to 6 Dec | MCP per D1, Claude Desktop demo | F4 |
| P7 Docs, demo, submit | 7 to 8 Dec | Discovery updates, video, submission | F6 |

Fri 27 Nov and Tue 1, Fri 4 Dec office hours: bring blockers.

## Cut order (if late)
1. F5 identity tiers: **already cut** (28 Nov). Only `payerAccount` recording remains, delivered in P2.
2. `POST /v1/proofs/verify` (keep `GET`).
3. MCP paid tools beyond three (keep technology, ai-summary, full).
4. Never cut: F2 payments, F1 registration, F3 anchoring + GET verify, a working MCP demo, the video.

## Go-live plan (for the submission)
1. Mainnet Account A and B with real identity (Concordium ID).
2. Register on the mainnet registry (docs show `<10082,0>`, but the MCP page calls it an example: confirm with `contract_info`, network mainnet [S10]) with the card hosted at `api.sitelenz.online`.
   - Decided 1 Dec 2026: the hackathon agent is registered on testnet from `staging.sitelenz.online` (D3). The mainnet registration is a **separate entry** pointing at `api.sitelenz.online`; the testnet entry is not moved or reused.
3. Price in USDR on mainnet (package default [C24]); keep CCD as an option.
4. Sponsor float: top up B; alert from `/health`.
   - Price floor: set `CONCORDIUM_MIN_PRICE_USD` to about `0.02` on mainnet, so every payment covers the sponsored transfer fee (about USD 0.014 [C90]). During the hackathon there is no floor and the USD price is the catalog price.
   - Batched anchoring, to cut the anchor cost per report: one RegisterData holding the Merkle root of many report hashes, each report keeping its Merkle path. **Not built**; per-report anchoring until then (about USD 0.0125 each [C90]).
5. Turn on in production behind the flag after a mainnet canary payment.
6. Publish the MCP package to npm.
7. Apply to the Concordium grants programme with usage data [C9].
