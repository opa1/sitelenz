# P2 - Concordium payments (24 to 27 Nov) - F2

Prerequisite: P1 approved, A and B funded, D2 decided.

## Steps

1. **Read first.** Read `node_modules/@x402/concordium` (2.24.0) `dist/cjs` for the facilitator and server schemes, and `@x402/core` server/facilitator typings. Confirm against ledger C14, C19 to C24, C35 to C37. Report any difference before coding.
2. **Facilitator adapter [C36].** In `facilitator.adapter.ts`:
   - Build the facilitator signer for Account B with `toConcordiumFacilitatorSigner(address, key, { host, port, useTls })` [S3].
   - `new ExactConcordiumScheme({ signer, requireFinalization: true, finalizationTimeoutMs: 60000, maxExpiryOffsetSeconds: <config max timeout> })` from `/exact/facilitator`.
   - `new x402Facilitator().register(CONCORDIUM_NETWORK, scheme)`.
   - Expose a `FacilitatorClient`: `verify`, `settle`, and async `getSupported` wrapping the sync one.
   - Add a spec-rule check the package skips [C16]: reject if `payTo` equals B. Config already prevents it; this is defence in depth.
3. **Resource server.** In `x402.module.ts`, when enabled: pass `[existingGoPlausibleClient, concordiumLocalClient]`, register the Concordium server `ExactConcordiumScheme` on the testnet network. When disabled: exactly today's construction.
4. **Requirements.** In the guard, when enabled, build both options with `buildPaymentRequirementsFromOptions` [C37]. Concordium: `price: { amount: <ANALYZE_PRICE in USD x CONCORDIUM_PRICE_UNITS_PER_USD, integer string>, asset: CONCORDIUM_ASSET }`, `payTo: A`, `maxTimeoutSeconds` from config. Algorand option: same values as today. Compare with the P1 baseline.
5. **Payer.** Read `payer` from the verify result (and settle result). Keep verify > settle order. Leave a clear hook between them for P6.
6. **Persistence.** Additive migration: `paymentNetwork`, `payerAccount`, `paymentTxHash` on `AnalyzeJob` (nullable). Populate for both networks.
7. **Health.** `/health` adds, when enabled: Concordium network, A and B addresses, B's CCD balance, `sponsorLow: true` when below the threshold [C22]. Balance lookup cached, short timeout, never fails `/health`.
8. **Timeouts.** Settlement can take 10 to 60 s [C19]. Find the Fastify request timeout, any reverse proxy timeout in the deploy config, and the client-side expectation in `/.well-known/x402`. Report; change only if needed and only for the paid routes.
9. **Tests.** Unit tests with adapters mocked: option list with flag on and off, routing per network, refused verify never settles, payer stored.
10. **Live check [HUMAN with agent].** Agent writes `scripts/concordium-pay-demo.mjs` (outside `src/`, ESM is fine here) using `@x402/fetch` + `@x402/concordium/exact/client` with Account C's key from a local env file. It allows the CCD asset explicitly [C29c]. Daniel runs it against local or staging for one light, one heavy, one composite endpoint. Record tx hashes and explorer links [C64], fee paid by B, amount paid by C.
11. **Negative live checks.** Wrong amount, wrong payTo, expired tx: confirm rejection codes [S3] and that no job was created.
12. **Algorand regression.** One Algorand testnet payment on the same build.

## Done when
`06-TESTING.md` P2 passes. Report includes measured fee per sponsored transfer and settlement time.
