# 03 - Guardrails (never break these)

## Production safety
1. Branch `feat/concordium` only. Never commit to `main`. Never push, merge or deploy without Daniel's explicit approval.
2. With `CONCORDIUM_ENABLED=false`, behaviour is identical to `main`: every test, endpoint, price, 402 body, webhook and discovery file.
   - **Approved exception (Daniel, 28 Nov 2026): the charge-then-refuse fix** (commit `bfc9a3f`). It changes the behaviour of PAID requests only, on both networks and with the flag off: the payment is verified, then the route and body are validated, then it is settled. A paid request with an invalid body, and a paid `GET` or `HEAD`, are refused without being charged (and without a `PAYMENT-RESPONSE` header); a bad payment is answered 402 even when the body is also invalid. **Unpaid 402 responses stay byte-identical** (`docs/baseline/`).
3. Production stays Algorand mainnet with Concordium off. Demo runs on a separate staging deployment.
4. Migrations are additive only: new nullable columns or new tables.
5. Algorand x402 code paths: only add Concordium as an extra option. Keep the 402-first rule (unpaid request, even with no body, gets 402 before validation).
6. Do not rename or change existing queues, job ids or the crawl cache. New queues get new names.
7. Do not upgrade `@x402/core`, `@x402/avm` or `@x402/extensions`. Install `@x402/concordium` at exactly `2.24.0` [C30]. `npm ls @x402/core` must show one version.

### Branch and deploy isolation (permanent)
- **Branch.** All Concordium work lives on `feat/concordium` only. Never commit, merge, rebase onto, cherry-pick into, or push to `main`. `main` is live production with real users.
- **Staging.** The feature is deployed separately from production: `feat/concordium` deploys to `staging.sitelenz.online` as its own service, with its own env file, database, Redis prefix and port. It never touches the production service, env, database or workflow.
- **Merge.** `feat/concordium` merges to `main` only after Daniel approves the mainnet go-live, through a reviewed PR, never directly. Until then, nothing on this branch is pushed without Daniel's explicit approval.

## Correctness
8. Never guess a package, version, method, contract address or payload format. Read the installed source (`node_modules/**/*.d.ts` and `dist`) or official docs first. If still unsure, stop and ask.
9. Follow the official spec `scheme_exact_concordium.md` [S2]. Where the package is looser than the spec (sponsor as recipient [C16]), follow the spec.
10. `feePayer` (Account B) must never equal `payTo` (Account A). Enforce in config validation.
11. The Agent Card is a committed file served byte for byte. Never generate it at runtime. Any change needs a new hash and `build_set_agent_uri`, done by Daniel.
12. Anchoring and identity lookups never fail, block or delay a paid analysis.
13. Never settle a payment for a call that will be refused.
14. Prices come from config and the catalog. Never hardcode a price.
15. Only `concordium-client.adapter.ts` and `facilitator.adapter.ts` import `@concordium/web-sdk` or `@x402/concordium` facilitator code. Tests mock them.

## Secrets
16. Keys live in `.env` only. Never commit, log, echo or return them, including in reports to Daniel and in error messages.
17. Concordium keys are testnet-only. Config rejects mainnet network IDs during the hackathon.
18. The MCP server never sends a user's key to SiteLenz or anywhere else.
19. Never request the faucet or send funds from code. Funding is a [HUMAN] step.

## Working style
20. One phase at a time; stop for approval at the end of each.
21. Each phase ends with: acceptance checks run, a report (what changed, what was verified and how, what differs from the pack), and a proposed commit message.
22. Code differs from the pack: follow the code, report the difference.
23. Small focused changes. No unrelated refactors.
24. `tsc`, lint (without introducing new errors), build and tests must pass before reporting done.
