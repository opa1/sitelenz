# 04 - Verification Ledger

Every factual claim the pack relies on is listed here with its status and source. Other files reference claims by ID (for example `[C12]`).

Status values:
- **VERIFIED**: confirmed from an official source, package source code, or a test we actually ran.
- **VERIFIED-3P**: confirmed only by third-party hackathon repos or tools. Treat as likely, not guaranteed.
- **UNVERIFIED**: not confirmed. Each one has a workaround and, where needed, a question for office hours (`07-OPEN-QUESTIONS.md`).

Research date: 23 Nov 2026. Official x402 repo inspected at commit `b711fa9` (23 Nov 2026).

## P1 findings

| ID | Claim | Status | Source |
|---|---|---|---|
| C80 | Key format: the Wallet for Web private key, as put in `.env`, is 64 hex characters (Ed25519) and `buildBasicAccountSigner` accepts it as is. For A and B, a message signed with the key verified against the on-chain credentials. | VERIFIED | S21 |
| C81 | Accounts A, B, C and D each have 1 credential with 1 key, account threshold 1 and credential signature threshold 1, so one key signs for the account. | VERIFIED (28 Nov 2026) | S21 |
| C82 | `getBlockItemStatus` returns `dataRegistered.data` as the RAW hex of the registered bytes, with no length prefix. `DataBlob.toJSON()` and `fromJSON()` do use a 2-byte length prefix, so verification must not decode with them. | VERIFIED | S21, S15 |
| C83 | RegisterData through the client adapter: submit 304 ms, finalized 5.7 s after submit (one sample). Account A pays; its balance fell by exactly the fee. | VERIFIED | S21 |
| C84 | Under Jest, the lazy `import()` in both Concordium adapters fails with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. Both adapters must be mocked. | VERIFIED | S21 |

## P2 findings

| ID | Claim | Status | Source |
|---|---|---|---|
| C90 | **Chain fee parameters, testnet, 28 Nov 2026** (height 51406195): `euroPerEnergy` 1/50000; `microGTUPerEuro` about 432,009,312. With the ECB rate of 27 Nov (1.0957 USD per EUR) 1 USD is about 394,277,000 microCCD. A sponsored transfer (635 energy) is about USD 0.0139, an anchor of a 109-byte payload (572 energy) about USD 0.0125. Mainnet (height 54885654, read only) is within 0.6%. Fees are fixed in EUR, so the CCD figures move with the exchange rate. | VERIFIED: `getBlockChainParameters`; the formula gave 5.486518 CCD for a transfer charged 5.486519 | S22, [docs](https://docs.concordium.com/en/mainnet/learn/transactions/transaction-fees.html) |
| C91 | Staging is `staging.sitelenz.online` (decision D3). Its A record is `129.213.16.57`, the same as `api.sitelenz.online` and the VM address in `deploy/README.md`; there is no AAAA record. | VERIFIED (28 Nov 2026): system resolver, 1.1.1.1, 8.8.8.8 and the authoritative server `lunar.dns-parking.com` | DNS queries; `deploy/README.md` |
| C92 | **Job ids** (unchanged from `main`): `sl_aj_` + a ULID from `ulid@3.0.2` (`src/common/utils/id.ts`): 48 bits of millisecond time and 80 random bits from the platform's cryptographic generator, not the monotonic variant. Unguessable; the time of creation is readable from the id. | VERIFIED: source of both | `main:src/common/utils/id.ts`, `node_modules/ulid` |
| C93 | Registry, testnet, 28 Nov 2026: `tools/list` returns 41 tools; the 12 we use are saved in `agent-card/registry-tools.json`. `contract_info` confirms CIS-8004 `<12802,0>` and CIS-8 `<12801,0>` (confirms C49). Every tool defaults to `mainnet` (confirms C48). | VERIFIED (live) | S10, S16 |
| C94 | `build_agent_card` without a token id returns a pre-mint card (`tokenAddress` null) and says to rebuild it with the token id after `register`, then pin the new hash with `build_set_agent_uri`. Our card: SHA-256 `64f5097a02ef1d4d3182bff7f2a2517f692442b7f184efa669271392c0cf1797`, 6124 bytes, equal to the tool's `metadata_hash_hex`. | VERIFIED (live tool result) | `agent-card/` |
| C86 | **`Transaction.getAccountTransactionHash` (web SDK 12.0.3) does not give the on-chain hash of a V1 (sponsored) transaction:** the V1 implementation hashes the serialized transaction without the block item kind byte, although its documentation says the byte is included. The correct hash is SHA-256 of `Transaction.serializeBlockItem(finalized)`. | VERIFIED: SDK source; the wrong value reproduced the recorded `43ca1486...`, the corrected one the chain's `11b57936...`; then confirmed on a live payment (`a2d28811...`) | S15, S22 |
| C87 | Fix for C86: `facilitator.adapter.ts` hashes the block item (commit `48d2f8d`). The recording signer also records the node's returned hash if it ever differs. Do not replace this with the SDK function without checking against a real transaction. | VERIFIED | S22 |
| C88 | Sponsored transfer timings. Three payments: whole paid request 8.9 s, 7.3 s and 9.4 s as seen by the client (includes the unpaid 402, signing and both round trips), job created 3.4 to 3.5 s after the block's slot time. Server-side paid request (verify, settle with finalization, job creation): 7.6 s (one sample). RegisterData finalized 5.7 s after submit (C83). All well inside the 60 s settlement timeout. | VERIFIED (small sample) | S22 |
| C89 | A forced finalization timeout answers 202 with a status link; the reconciler then creates exactly one job under the on-chain hash (about 25 s later, on its 30 s schedule), and a restart creates no second one. | VERIFIED live | S22 |
| C95 | **Secret scan before the first push, 29 Nov 2026** (84 commits, all refs; gitleaks scanned 83, the other is a pure rename): gitleaks 8.30.1 reported one finding, `generic-api-key` at `README.md:5` in commit `1327e23`. **Accepted by Daniel as a false positive:** the line is identical to one in the NestJS starter README (a badge link), matches no local secret, is already public on `main` and is gone from the current file. A search by value for the three Concordium keys (A, B, C; no D key is configured) and the other secrets in `.env` and `.env.buyer` found no match. | VERIFIED (scan); accepted 30 Nov 2026 | S23 |
| C99 | **SiteLenz is registered on testnet**: token 1597, address `JyP9V3C49yuXdooQF4fSA`, tx `2bd20449334b83bb3ed2054ff08ab2ada6b66103aa6a9962cf5d31965f2b0a9f`. `register` set the agent wallet to the owner, so no `setAgentWallet` is needed. With the pre-mint card, `verify_agent_card` matched and `check_badge` was invalid only on `tokenAddress`. | VERIFIED (1 Dec 2026) | S25 |
| C100 | **`Transaction.getAccountTransactionHash` (web SDK 12.0.3) is wrong for ordinary (V0) transactions too**, extending C86: it leaves out the block item kind byte. The chain's hash is SHA-256 of `serializeBlockItem`, whose first byte is that kind. Seen on the registration (computed `b2471b26...`, chain `2bd20449...`) and reproduced by re-signing the same transaction offline. The app is unaffected: it uses the node's returned hash or C87's. | VERIFIED (1 Dec 2026) | S25 |
| C101 | **Secret scan before the second registration push, 1 Dec 2026:** gitleaks 8.30.1 reported one new finding, `generic-api-key` at `agent-card/registration.json:16` in commit `827654b`. **Accepted by Daniel as a false positive:** the value is the public badge token address of the registered agent (C99). A search by value for the local keys and secrets found no match. | VERIFIED (scan); accepted 1 Dec 2026 | S23 |
| C102 | **The agent now points at the version 2 card and its badge is valid.** `setAgentURI` tx `cb8cd47d9cc80911e3e11da7cae3fdd6a2557e42e1ffd50d548f1b1ef39cd5c4`, 15.937465 CCD, 1905 energy; URI `https://staging.sitelenz.online/.well-known/agent-card.v2.json`, hash `8c2a8c9da064e1cc9f6afe47c81d92f1f1446596bcf4e82f5a7bfeb1bb27ca47`. Then `verify_agent_card` matched and `check_badge` returned `badge_valid: true` with no issues. The corrected transaction hash (C100) equalled the node's on this send. | VERIFIED (1 Dec 2026) | S25 |
| C103 | **Payer identity provider (web SDK 12.0.3).** `getAccountInfo` returns `accountCredentials` (`lib/esm/types.d.ts:993`), each a `Versioned` initial or normal credential (`:955`, `:101`) whose `contents.ipIdentity` is the provider's number (`:714`); index 0 always exists. `getIdentityProviders()` (`grpc/GRPCClient.d.ts:374`) lists `ipIdentity` and `ipDescription.name` (`types.d.ts:1042`). On testnet, 1 Dec 2026: account C's credential names provider 0, "Concordium testnet IP" (account read 650 ms, provider list 197 ms, one sample). Testnet identities are not really verified [C63]. Only the id is read, never revealed attributes. | VERIFIED (types and live read) | S26 |
| S27 | A local flag-on build of this branch at floor 0 and 0.035, with throwaway keys and a scratch database, 5 Dec 2026 (no payment, no anchor) |
| C104 | **`canonicalize` in this app.** It is loaded with a dynamic `import()` inside `src/proofs/canonicalizer.ts`, which Jest cannot execute (as C34), so Jest replaces that class. The real package is checked in plain Node from the spec against fixed vectors: the two RFC 8785 examples (numbers, strings, literals; key order) and a stored report. Closes the UNVERIFIED Jest note in C40. | VERIFIED (1 Dec 2026) | S5, S26 |

## Go-live items

| ID | Item | Status | Source |
|---|---|---|---|
| C85 | Review before mainnet: `uuid@8.3.2`, pulled in by `@concordium/web-sdk@12.0.3`, has the moderate advisory GHSA-w5hq-g745-h8pq (missing buffer bounds check in v3/v5/v6 when `buf` is passed). It is the only new advisory the Concordium packages add; npm reported no fix on 26 Nov 2026. No import of `uuid` was found in the SDK `lib` files (source maps and minified bundles not searched). | OPEN | S21, https://github.com/advisories/GHSA-w5hq-g745-h8pq |
| C96 | **Concordium price floor for mainnet** (`CONCORDIUM_MIN_PRICE_USD`; 0 during the hackathon): about **USD 0.02 with batched anchoring**, about **USD 0.035 if every payment is anchored on its own**. A sponsored transfer is 0.0127 EUR (about USD 0.0139) and a per-report anchor about 0.0114 EUR (about USD 0.0125) [C90]. At 394 CCD per USD, USD 0.02 is 1.37 times the transfer fee of 30 Nov 2026 and USD 0.035 is 1.27 times transfer plus anchor. The rate is a fixed setting and fees follow the chain: review both at go-live. Nothing enforces the floor, and batched anchoring is not built. | OPEN | S24, [C90] |
| C97 | **Six endpoints lose money on every sponsored Concordium payment** at the production prices read on 30 Nov 2026: technology (USD 0.002), security (0.002), seo (0.003), business (0.003), ux-accessibility (0.008) and screenshots (0.01) are all below the transfer fee (about USD 0.0139). performance (0.015) barely covers it, and not once an anchor is added. Measured on staging: a technology payment of 0.788 CCD cost the sponsor 5.731611 CCD. Resolved by the floor in C96, or by accepting the subsidy. | OPEN | S24 |
| C98 | **No alert on a low sponsor balance.** `/health` reports `sponsorLow`, but nothing in the app acts on it, and it is `null` whenever the 2 s balance lookup times out (seen on staging, 30 Nov 2026). Payments do not depend on the lookup; an empty sponsor account would fail them. Needed before mainnet: external monitoring that treats a lasting `null` as an alarm. | OPEN | S24 |
| C105 | **How the price floor is applied** (read in code and shown on a local flag-on build, 5 Dec 2026). It affects the Concordium offer only: `max(configured USD price, CONCORDIUM_MIN_PRICE_USD)` per endpoint, at `CONCORDIUM_PRICE_UNITS_PER_USD`, rounded up to a whole micro-unit; the Algorand offer is built from the unchanged price. One function (`concordiumAmount`) gives the amount for the 402 offer, the discovery files and `GET /v1/analyze`; the MCP spend caps and the payment check use the amount in the offer. Local 402s: floor 0 gave technology 788000 and full 315200000 microCCD; floor 0.035 gave technology 13790000 and full 315200000; Algorand stayed 2000 and 800000 in both. A payment for the unfloored amount is refused. Fee figures: sponsored transfer about 5.919 CCD, anchor about 5.024 CCD (our measurements of 5 Dec 2026). | VERIFIED (code, tests, local boot; not on staging) | S27 |

## Sources

| ID | Source |
|---|---|
| S1 | Hackathon page: https://www.concordium.com/article/concordium-trusted-agents-hackathon-encode-club |
| S2 | Official spec: https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_concordium.md |
| S3 | Official package README: https://github.com/x402-foundation/x402/blob/main/typescript/packages/mechanisms/concordium/README.md |
| S4 | `@x402/concordium` source code, read directly: `src/constants.ts`, `src/defaultAssets.ts`, `src/exact/{client,server,facilitator}/scheme.ts` (2.32.0), and the published `dist/cjs` of 2.24.0 |
| S5 | npm registry metadata (`npm view`) for `@x402/concordium`, `@x402/core`, `@concordium/web-sdk`, `@x402/mcp`, `@x402/fetch`, `@modelcontextprotocol/sdk`, `canonicalize` |
| S6 | Our own runtime tests, 23 Nov 2026, on Node 22.23.4 and Node 24.22.3 (details in C30 to C34) |
| S7 | `@x402/core` 2.24.0 type definitions (`x402ResourceServer`, `FacilitatorClient`, `x402Facilitator`) |
| S8 | Agent Card docs: https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/agent-card.html |
| S9 | Agent Registry how-to: https://docs.concordium.com/en/mainnet/how-to/integrations/agent-registry.html |
| S10 | Agent Registry MCP reference: https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/mcp-service.html |
| S11 | CIS-8004 reference: https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/cis-8004.html |
| S12 | Protocol 10 sponsored transactions: https://proposals.concordium.com/updates/P10.html |
| S13 | Request test CCD: https://docs.concordium.com/en/mainnet/tutorials/plt/request-ccd.html and https://docs.concordium.com/en/mainnet/tutorials/setup-env.html |
| S14 | Request PLT issuance: https://docs.concordium.com/en/mainnet/tutorials/plt/request-plt.html |
| S15 | `@concordium/web-sdk` 12.0.3 source: `lib/esm/types/DataBlob.js`, `transactions/Payload.d.ts` |
| S16 | P0 audit report from Daniel's Claude Code session (live calls to the hosted MCP) |
| S17 | Third-party hackathon repos: Verified Deal Room (Sathyagithub1), x402-doctor PR #544 and x402-examples PRs #399/#432 (Fizzl13), age-gated-agent-purchasing (skymiller1509-blip), MainsMarker (tab-for-akshay), verified-counterparty (onepolymath) |
| S18 | `@x402/mcp` README in the official repo: `typescript/packages/mcp/README.md` |
| S19 | Concordium x402 Foundation article: https://www.concordium.com/article/concordium-x402-foundation |
| S20 | Concordium SDK sponsored-transaction docs: https://docs.concordium.com/concordium-node-sdk-js/12.0.1/pages/transactions.html |
| S21 | Our own P1 checks in this repo and on Concordium testnet, 23 to 28 Nov 2026: `scripts/concordium-smoke.cjs`, `scripts/registerdata-probe.cjs`, `tsc`, Jest, `npm audit --omit=dev` |
| S22 | Our own P2 live payments on Concordium testnet, 28 Nov 2026: `scripts/concordium-pay-demo.mjs`, server logs, chain reads by transaction hash |
| S23 | Secret scan of this repository, 29 Nov 2026: `gitleaks git --log-opts=--all --redact`, and a search of every git object for the local key values (values never printed) |
| S24 | Staging payment of 30 Nov 2026, tx `ea1d08feb68ed2501baf7e7d3fa000e774ee6edbdcfd07e7baf0c61d6b8c0b81` read on chain; production prices from its unpaid 402 responses the same day; Daniel's report of the staging logs |
| S25 | Our registration on testnet, 1 Dec 2026: `scripts/registry-submit.mjs`, chain reads by hash, and the registry's `agent_of`, `get_agent_wallet`, `verify_agent_card` and `check_badge` |
| S26 | `@concordium/web-sdk` 12.0.3 type declarations in this repo, and our read of account C and the provider list on testnet, 1 Dec 2026 |

## Hackathon

| ID | Claim | Status | Source |
|---|---|---|---|
| C1 | Build phase 19 Nov to 9 Dec 2026, on testnet. Deadline 9 Dec 23:59 UTC, platform locks. Judging 10 to 11 Dec. | VERIFIED | S1 |
| C2 | Office hours Tuesdays and Fridays 15:00 UTC from 24 Nov. | VERIFIED | S1 |
| C3 | Must make meaningful use of at least one component: badge, Agent Registry, ERC-8004 Agent Card, x402 with sponsored fees, hosted MCP Server, A2A support. | VERIFIED | S1 |
| C4 | Submission: description, public repo, demo video up to 3 minutes, CCDExplorer link, short go-live plan. | VERIFIED | S1 |
| C5 | Judging: depth of Concordium identity, Agent Registry and agent payments; believable route to mainnet and real users; core flow works end to end; real problem. Transaction counts do not matter. | VERIFIED | S1 |
| C6 | "Projects must start from an agent you already run." | VERIFIED | S1 |
| C7 | SiteLenz (a paid API with an AI summary endpoint) qualifies as "an agent you already run". | UNVERIFIED | Workaround: frame SiteLenz as a seller agent that other agents hire, back it with the MCP server and the registry entry. Ask at office hours (Q1). |
| C8 | Whether MCP or A2A is mandatory. | VERIFIED (neither is stated as mandatory) | S1 |
| C9 | No cash prizes listed; route into the 75M CCD grants programme. | VERIFIED | S1 |

## x402 on Concordium

| ID | Claim | Status | Source |
|---|---|---|---|
| C10 | `@x402/concordium` is official, merged into the x402 repo on 26 June 2026, with client, server and facilitator. | VERIFIED | S19, S5 |
| C11 | Network IDs: testnet `ccd:4221332d34e1694168c2a0c0b3fd0f27`, mainnet `ccd:9dd9ca4d19e9393877d2c44b70f89acb`. | VERIFIED | S2, S4 |
| C12 | Testnet gRPC `grpc.testnet.concordium.com:20000` (TLS). | VERIFIED | S4, S13 |
| C13 | Asset is `"CCD"` (native, 6 decimals, microCCD) or a PLT symbol (decimals from chain). Amounts are atomic strings. | VERIFIED | S2, S4 |
| C14 | `extra.feePayer` = the sponsor account. The server copies it from the facilitator's `/supported` kinds (`getExtra`). | VERIFIED | S2, S4 |
| C15 | Spec rule 9: the sponsor MUST NOT be the sender, recipient or authority of the transfer. So `feePayer` must not equal `payTo`. | VERIFIED | S2 |
| C16 | The package implementation only rejects sponsor-as-sender; it intentionally does NOT reject sponsor-as-recipient. | VERIFIED | S4 (facilitator `checkPayloadSafety` comment) |
| C17 | Third-party validators fail an option where `feePayer` equals `payTo`. | VERIFIED-3P | S17 (x402-doctor #544) |
| C18 | Decision from C15 to C17: use two accounts. Account A (SiteLenz) = `payTo`. Account B (sponsor) = `feePayer`. | DECISION | follows spec |
| C19 | The facilitator verifies 9 rules, adds the sponsor signature, submits, waits for finalization (default timeout 60 s, about 10 s typical). | VERIFIED | S2, S3, S4 |
| C20 | Client sets expiry to `now + maxTimeoutSeconds - 5`; `maxTimeoutSeconds` must be an integer above 5. Facilitator caps expiry at `min(600, maxTimeoutSeconds)`. | VERIFIED | S4 |
| C21 | Facilitator `verify()` returns `{ isValid, payer }`; settle returns `payer` and the tx hash. | VERIFIED | S2, S4 |
| C22 | Facilitator preflight checks the payer's balance. It does NOT check the sponsor's balance. | VERIFIED | S4 |
| C23 | Server scheme payment flow default is `authorization` (verify before handler, then settle). | VERIFIED | S4 (2.24.0 and 2.32.0) |
| C24 | Dollar prices (`"$0.01"`) resolve to USDR by default. Native CCD is never a silent fallback; CCD must be given as `{ amount, asset: "CCD" }` or via a money parser. | VERIFIED | S3, S4 |
| C25 | The package lists USDR as the default asset on testnet too. | VERIFIED (in code) | S4 |
| C26 | A buyer can obtain test USDR on testnet. | UNVERIFIED | README says no universal PLT faucet (S3); PLT issuance is a manual request (S14). Workaround: price in CCD on testnet (C27). Ask (Q3). |
| C27 | Test CCD comes from the wallet faucet: Wallet for Web (testnet) > Activity > Request CCD. Only once per account, and only before the account has any incoming transaction. | VERIFIED | S3, S13 |
| C28 | Faucet amount: 20,000 CCD per account. Four new accounts each held exactly 20,000 CCD on chain after one faucet request. (The 2,000 CCD docs page did not match.) | VERIFIED (28 Nov 2026) | S21, S13 |
| C29 | Facilitators support networks, not tokens. Concordium supports CCD or any PLT via sponsored V1 transfer. | VERIFIED | https://docs.x402.org/core-concepts/network-and-token-support |
| C29a | No official public Concordium testnet facilitator exists; builders self-host. | VERIFIED-3P | S17 (age-gated repo); MainsMarker runs an independent one. Ask (Q2). |
| C29b | Testnet fees, measured by us. **RegisterData** (39-byte payload): 4.054487 CCD, 502 energy, tx `fe62cb5979bd380503daece37a7526e35535b04ac297a846557137153a4fe8ad`. A longer anchor payload (C60) will use more energy. **Sponsored CCD transfer** (paid by the sponsor): 5.491894 CCD, 635 energy, four payments on 28 Nov 12:20 to 12:35 UTC, e.g. `11b57936b4310862070eb525572bad6458d9c22a0e491cf079f92f673030819f`; 5.486519 CCD at 13:02 UTC for the same energy (`a2d2881104f9801feb33d6d02887af76b0da0eec6165b4860d360371538c9115`), so the CCD fee moves with the chain's exchange rate. Third parties had reported 4.7 to 4.9 CCD. | VERIFIED (28 Nov 2026) | S21, S22. Measure the anchor in P4. |
| C29c | Some buyers only accept the package's default assets, so a CCD-priced option needs the buyer to allow CCD explicitly. | VERIFIED-3P | S17 (x402-examples #432). Our MCP client sets this itself. |

## Packages and runtime

| ID | Claim | Status | Source |
|---|---|---|---|
| C30 | `@x402/concordium@2.24.0` exists and depends on `@x402/core ~2.24.0` and `@concordium/web-sdk ^12.0.0`. **No upgrade of the Algorand x402 packages is needed.** (Corrects P0.) | VERIFIED | S5 |
| C31 | `@x402/concordium` ships dual CJS and ESM builds with subpaths `/exact/client`, `/exact/server`, `/exact/facilitator`. | VERIFIED | S5 |
| C32 | `@concordium/web-sdk` 12.0.3 is ESM-only (`"type": "module"`). | VERIFIED | S5 |
| C33 | In plain Node (22.23.4 and 24.22.3), `require()` of `@x402/concordium` (all subpaths), `@concordium/web-sdk`, `canonicalize` (via `.default`) and the MCP SDK works. | VERIFIED | S6 |
| C34 | In Jest 30 (CJS mode), requiring anything that loads `@concordium/web-sdk` FAILS on both Node 22 and Node 24 ("Must use import to load ES Module"). `jest.mock(...)` with a factory avoids loading it and passes. | VERIFIED | S6 |
| C35 | `x402ResourceServer` accepts an array of facilitator clients; `initialize()` maps kinds per network/scheme, earlier clients take precedence. | VERIFIED | S7 |
| C36 | `FacilitatorClient` may be HTTP or local (`verify`, `settle`, async `getSupported`). `x402Facilitator` has `register(networks, scheme)`, `verify`, `settle`, and a sync `getSupported`, so a thin async adapter makes it a local client. | VERIFIED | S7 |
| C37 | `buildPaymentRequirementsFromOptions` builds requirements for several options (multi-network accepts). | VERIFIED | S7 |
| C38 | `@x402/mcp` (official) exists at 2.24.0 and 2.32.0: paid MCP tools on the server side, auto-paying MCP client. | VERIFIED | S5, S18 |
| C39 | `@modelcontextprotocol/sdk` 1.32.2 is dual CJS/ESM; `McpServer` and `StdioServerTransport` load under `require`. | VERIFIED | S5, S6 |
| C40 | `canonicalize` 5.1.0 (RFC 8785) is ESM-only; works under `require` via `.default` in plain Node. In Jest it needs the same handling as C34 or a mock. | VERIFIED (plain Node); Jest behaviour UNVERIFIED | S5, S6 |
| C41 | `@x402/fetch@2.24.0` exists. | VERIFIED | S5 |

## Agent Registry, Agent Card, badge

| ID | Claim | Status | Source |
|---|---|---|---|
| C42 | Each agent is a CIS-8004 (CIS-2) NFT owned by a Concordium account, with `agent_uri` and `metadata_hash` (SHA-256 of the card bytes). | VERIFIED | S11 |
| C43 | Verification hashes the **raw response body** of `agent_uri` and compares it with `metadata_hash`. No canonicalization. So the card must be served byte-for-byte identical to the hashed file. | VERIFIED | S8, S9 |
| C44 | Any card change requires `build_set_agent_uri` with the new hash, signed and submitted. | VERIFIED | S8, S9 |
| C45 | Native registration: `build_agent_card` > host the exact bytes > `build_register` (`agent_uri`, `metadata_hash_hex`, sender) > sign and submit > `verify_agent_card(token_id)` returns `match: true`. | VERIFIED | S9 |
| C46 | `build_register` returns the receive name, parameter and a suggested energy; the caller signs and submits an ordinary contract update to `CIS-8004.register` on `<12802,0>`. `scripts/registry-submit.mjs` does it with the web SDK. | VERIFIED (1 Dec 2026, C99) | S10, S25 |
| C47 | Hosted MCP: `https://agent-registry-mcp.concordium.com/mcp`, JSON-RPC, no auth, per-IP rate limits (429 + Retry-After). | VERIFIED | S10 |
| C48 | Hosted MCP defaults to mainnet; tools take a network argument (`testnet`). | VERIFIED | S16 (live), S10 (`contract_info` with testnet) |
| C49 | Testnet registry `<12802,0>`, CIS-8 `<12801,0>`. | VERIFIED | S16 (live), S17 |
| C50 | Card fields from A2A v1.0 and ERC-8004; `services` is an open list (A2A and MCP are examples). Only `provider` and `documentationUrl` are marked optional. Badge goes in `capabilities.extensions` with URI `https://docs.concordium.com/a2a-extensions/concordium-badge/v1`; `build_agent_card` injects it. | VERIFIED | S8 |
| C51 | An A2A or MCP entry is required in the card. | VERIFIED (not required by the docs) | S8. Ask what judges expect (Q4). |
| C52 | Exact pass/fail rule of `check_badge`. | UNVERIFIED | S10 lists what it checks, no single rule. Workaround: run it and fix what it reports. Ask (Q5). |
| C53 | `agentWallet` is a reserved metadata key set via `build_set_agent_wallet`, with proof via `set_agent_wallet_canonical_bytes`. Transfers clear it. | VERIFIED | S9, S10 |
| C54 | Discovery tools (`search_agents`, `list_agents`) need the Indexer; lookup by domain is not native. | VERIFIED | S10 |
| C55 | `check_account_badges` exists (badges owned by an account). | VERIFIED (name and purpose only) | S10. Parameters: read from `tools/list`. |
| C56 | Registration cost on testnet: 20.703323 CCD (2459 energy) for one `register` with a URI and a hash. The suggested limit of 30000 energy is far more than needed. | VERIFIED (1 Dec 2026) | S25 |

## Chain features

| ID | Claim | Status | Source |
|---|---|---|---|
| C57 | Protocol 10 sponsored transactions: the sponsor co-signs and pays the fee. | VERIFIED | S12 |
| C58 | Web SDK 12: `Transaction.sponsor`, V1 transactions, `sendTransaction`. | VERIFIED | S15, S20 |
| C59 | RegisterData stores an arbitrary byte array, max 256 bytes (SDK throws above that). A 39-byte payload was accepted and finalized on testnet. | VERIFIED | S15, S21 |
| C60 | Our anchor payload `sitelenz:v1:<64 hex>` is 76 bytes. It carries no job id (changed 28 Nov 2026 for privacy). By the energy formula behind C90 it should cost about 539 energy; measure it in P4. | VERIFIED (arithmetic: 12 + 64); energy INFERRED | agent must assert length < 256 in code |
| C61 | SiteLenz pays its own RegisterData and registry fees from Account A. Sponsorship of these is not needed. | DECISION | avoids the unverified question of sponsoring RegisterData |
| C62 | Every Concordium account is tied to an identity issued by an identity provider. | VERIFIED | Concordium docs (identity layer); S9 |
| C63 | Testnet identities are issued without real verification. | VERIFIED-3P | S17 (age-gated repo). Say so in the demo. |
| C64 | Explorer links: `https://ccdexplorer.io/testnet/transaction/<hash>` and `/account/<address>`. | VERIFIED | S4 (`getExplorerTxUrl`) |

## SiteLenz codebase (from the P0 audit)

| ID | Claim | Status | Source |
|---|---|---|---|
| C70 | x402 setup: `src/x402/x402.module.ts` builds one resource server, one `HTTPFacilitatorClient`, one `ExactAvmScheme`. `x402.guard.ts` builds one ResourceConfig, verifies and settles in the guard, ignores `payer`. | VERIFIED | S16 |
| C71 | Catalog `src/analyze/analyze-endpoint-catalog.ts` (`ANALYZE_ENDPOINT_CATALOG`, `withAnalyzePrices()`) feeds discovery, `/.well-known/x402`, `/health`. | VERIFIED | S16 |
| C72 | `src/discovery/discovery.controller.ts` serves `/`, `/llms.txt`, `/.well-known/ai-plugin.json`, `agent.json`, `agent-card.json` (both from one `AGENT_CARD` constant), `mcp.json`. Prices are hardcoded there. | VERIFIED | S16 |
| C73 | Job completion at `base-analyze.processor.ts:113` (`completeJob`), failure at `:131`. | VERIFIED (line numbers as of `dce21a8`) | S16 |
| C74 | Throttling in `app.module.ts`: global 200/min, analysis-create 10/min, in-memory. | VERIFIED | S16 |
| C75 | Jest: 9 suites, 70 tests. Three pre-existing prettier errors. `npm run lint` runs `--fix`. | VERIFIED | S16 |
| C76 | Dockerfile uses `node:24-bookworm-slim` in all stages, with no patch pin (24.22.3 on 28 Nov 2026). Local dev Node is 22.23.2. | VERIFIED | S16, S21 |
| C77 | Pack lives at `docs/` in the repo. Branch `feat/concordium` from `main` after `dce21a8`. | VERIFIED | S16 |
| C78 | The GET 402 probe exists on all 10 analyze controllers: each returned 402 locally, as did the bodyless POST (`docs/baseline/`). | VERIFIED | S21 |
| C79 | TypeScript resolves the package subpath exports. `tsconfig.json` has `module` and `moduleResolution` set to `nodenext` (TypeScript 5.9.3); imports of all three `@x402/concordium` subpaths, the web SDK and `canonicalize` type-check, compile and load in plain Node. | VERIFIED | S21 |
