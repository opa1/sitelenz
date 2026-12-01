# 01 - PRD

## Problem

Agents that buy web intelligence cannot tell who stands behind the seller, and cannot prove later that a report came from that seller unchanged. SiteLenz today is paid per call on Algorand, but its identity is a domain name and its reports are plain JSON anyone could edit.

## Goal

SiteLenz on Concordium testnet becomes:
1. a registered agent with a Verified by Concordium badge,
2. payable via x402 with sponsored fees,
3. a producer of reports anyone can verify on-chain,
4. usable from any MCP client,
5. aware of who is paying.

All of it additive, behind a flag. Algorand production unchanged.

## Non-goals

- Replacing or changing Algorand payments.
- Selling registry lookups (free tools exist; Daniel rejected this).
- Mainnet anything during the hackathon.
- Attribute-gated access (age, country) or zero-knowledge proof requests.
- Price discounts by identity.
- An A2A server (unless office hours say judges expect it, Q4).
- Running a public facilitator for other people.

## Users

1. AI agents and frameworks calling SiteLenz over HTTP or MCP.
2. Developers who want proof a report is authentic.
3. Judges, who need an end-to-end flow with CCDExplorer links [C4, C5].

## Features

### F1. SiteLenz as a registered, verified agent
- Account A (SiteLenz) owns a CIS-8004 agent on the testnet registry `<12802,0>` [C42, C49].
- Agent Card built with `build_agent_card` [C45, C50]: name, description, skills (one per endpoint), owner, badge extension. `services` lists only endpoints that really exist [C51]. No A2A entry unless Q4 says otherwise.
- The card is a committed file served byte for byte at its `agent_uri` [C43]. Any change means a new hash and `build_set_agent_uri` [C44].
- `agentWallet` set to Account A so buyers can check `payTo` matches the agent [C53].

**Acceptance:** `verify_agent_card(token_id)` on testnet returns `match: true`; `check_badge` reports valid (or every reported problem is fixed) [C52]; card hash in a CI test equals the on-chain hash.

### F2. x402 payments on Concordium testnet with sponsored fees
- Every paid endpoint's 402 lists Algorand (as today) and, when `CONCORDIUM_ENABLED=true`, a Concordium `exact` option on `ccd:4221332d34e1694168c2a0c0b3fd0f27` [C11].
- `payTo` = Account A. `extra.feePayer` = Account B (sponsor) [C14, C15, C18].
- SiteLenz runs the facilitator in-process with the official `@x402/concordium` facilitator scheme [C19, C36]. No separate service.
- Asset on testnet: `CCD`, amounts in microCCD [C13, C24]. USDR stays configurable for later [C25, C26].
- The caller pays no fee; Account B pays it [C57]. The caller does need CCD for the price itself.
- The job records `paymentNetwork`, `payerAccount`, settlement tx hash.
- `/health` shows Account B's CCD balance and a low-balance warning (the facilitator does not check it [C22]).

**Acceptance:** one paid call per category (light, heavy, composite) settles on testnet, each with a CCDExplorer link [C64]; the 402 body on the Algorand option is byte-identical to before when the flag is off and unchanged in content when on; an Algorand testnet payment still works on the same build.

### F3. Provable reports
- On job completion, hash the result with RFC 8785 canonical JSON + SHA-256 (our own rule, documented publicly).
- Background anchor job sends RegisterData from Account A with payload `sitelenz:v1:<sha256hex>` (76 bytes, limit 256) [C59, C60]. Account A pays the fee [C61]. The payload carries **no job id**: the job id unlocks the result, and the chain is public.
- Result response gains a `proof` block: hash, anchor tx hash, status, explorer link, agent token id. The proof block is what links a report to its anchor transaction.
- Free endpoints:
  - `GET /v1/proofs/:analyzeJobId`: recompute from the stored result, check the chain.
  - `POST /v1/proofs/verify`: body is a report someone holds, with its proof block; recompute and check against the anchor transaction it names.
- Valid only if: on-chain payload matches hash and job id, sender is Account A, Account A owns the registered SiteLenz agent and it is Active.

**Acceptance:** a completed paid job gets anchored; editing one field of the report makes verification fail; anchoring failure never fails or delays the analysis.

### F4. SiteLenz MCP server (Daniel: very important)
Two shapes exist. Daniel picks one (D1, `07-OPEN-QUESTIONS.md`):
- **Option A (recommended): local stdio package** in `mcp-server/`. Works in Claude Desktop, Claude Code, Cursor today. Wraps the HTTP API. Pays with the user's own key kept locally, via the official x402 client packages [C41]. Spend caps per call and per session.
- **Option B: hosted paid MCP** at `/mcp` on SiteLenz using `@x402/mcp` [C38]. Gives the Agent Card a real MCP `services` entry. Needs MCP clients that can pay x402, which fewer clients support today.

Tools either way:
- Paid: one per endpoint (`analyze_technology` ... `analyze_full`); waits for completion, returns result with its proof block.
- Free: `list_endpoints`, `get_job`, `get_result`, `retry_job`, `verify_report`, `sitelenz_identity` (registry entry and badge via the hosted registry MCP, `network: testnet` [C48]).

**Acceptance:** from Claude Desktop (Option A) a user asks for an analysis, approves, the tool pays on Concordium testnet, returns the report, and `verify_report` confirms it.

### F5. Payer identity (slim; restored 1 Dec 2026)
- After verify and before settle, read which identity provider is behind a Concordium payer [C103]. Short timeout (1.5 s), cached. It never blocks or fails a payment: on any error the answer is `unknown`.
- Stored on the payment and the job (`payerIdentityProvider`) and shown in the result: "paid by an identity-backed Concordium account, identity provider: <name>".
- Algorand payments are unchanged. The demo must say testnet identities are not really verified [C63].

**Acceptance:** a Concordium-paid result names the provider; with the lookup failing, the payment still succeeds and the result says `unknown`.

The tiers below stay **cut**.

#### Cut: identity-aware access tiers
- After verify and before settle, read the payer (`verify()` returns it [C21]).
- Tiers:
  - `verified_agent`: payer account owns an Active agent with a valid badge (`check_account_badges` [C55]).
  - `identity_backed`: any Concordium payer [C62].
  - `other`: Algorand. Behaviour unchanged.
- Effect: higher rate limit for `verified_agent`; `callerTier` stored on the job and shown in the report.
- Lookups cached with short timeouts; on timeout fall back to `identity_backed`. Never settle a call that will be refused.
- Demo must say testnet identities are not really verified [C63].

**Acceptance:** a badge-holding test account and a plain account get different tiers and limits; Algorand unaffected.

### F6. Discovery and docs
- `/llms.txt`, `/.well-known/*`, `GET /v1/analyze`, Swagger, README describe Concordium payments, proofs, verify endpoints, MCP server.
- Hardcoded discovery prices replaced by catalog prices [C72].
- `agent.json` unchanged. `agent-card.json` decision in D3.

## Success criteria

1. One end-to-end demo: an agent checks SiteLenz's badge, pays on Concordium testnet with zero fee, gets a report, anyone verifies it on-chain.
2. Every Concordium action has a CCDExplorer link.
3. Algorand production untouched.
4. Go-live plan in `05-ROADMAP.md`.

## Risks

| Risk | Mitigation |
|---|---|
| SiteLenz not seen as "an agent you already run" [C7] | Frame as a seller agent; MCP + registry; ask Q1 on 24 Nov |
| Sponsor runs out of CCD | `/health` balance warning; spare funded accounts [C27, C28] |
| Card bytes change silently | Serve from file; CI hash test |
| Jest cannot load the SDK [C34] | Adapters + mocks; plain-Node smoke script |
| Settlement adds about 10 s latency [C19] | Check request timeouts in P2 |
| Hosted registry MCP rate limits [C47] | Cache; retry on 429 with Retry-After |
