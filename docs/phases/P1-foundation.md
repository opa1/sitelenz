# P1 - Foundation (23 to 24 Nov)

Goal: everything needed to start Concordium work, with zero behaviour change.

## Steps

1. **Pack.** Replace the v1 pack files in `docs/` with v2 (delete v1 files that v2 does not contain). Commit alone: `docs: replace Concordium build pack with verified v2`.
2. **Lint.** Fix only the three pre-existing prettier errors [C75]. Run prettier on those files only, not `npm run lint` (it runs `--fix` across the repo). Commit alone: `style: fix pre-existing prettier errors in discovery controller`.
3. **Baseline.** With the current code, start the app locally (flag absent) and save the 402 response body and headers of every paid endpoint to `docs/baseline/`. Use the `POST` route with no body. Also try the `GET` route on each controller and report which ones return 402 [C78]. Do not fix anything.
4. **Node version.** Report `node -v` locally and the exact image tag in the `Dockerfile` [C76].
5. **Dependencies.**
   - `npm install --save-exact @x402/concordium@2.24.0` [C30].
   - Add `@concordium/web-sdk` as a direct dependency at the version npm resolved for `@x402/concordium` (check `npm ls @concordium/web-sdk`; one copy only).
   - `npm install --save-exact canonicalize@5.1.0` [C40].
   - Confirm `npm ls @x402/core` shows only 2.24.0. Do not touch `@x402/avm`, `@x402/extensions`, `@x402/core`.
   - If npm wants to change any existing package version, stop and report.
6. **Module resolution [C79].** Check `tsconfig.json` (`module`, `moduleResolution`) and how `@x402/avm` subpaths are imported today. Add a throwaway import of `@x402/concordium/exact/server` and run `tsc --noEmit`. Report. Remove the throwaway.
7. **Smoke script.** `scripts/concordium-smoke.cjs` (plain Node, not Jest): require `@x402/concordium`, its three subpaths, `@concordium/web-sdk`, `@concordium/web-sdk/nodejs`, `canonicalize` (`.default`). Connect to the testnet node from env [C12], print the consensus/genesis info, and, if `CONCORDIUM_SITELENZ_ACCOUNT` / `CONCORDIUM_SPONSOR_ACCOUNT` are set, their CCD balances. Never print keys. Run it locally and inside the `node:24` image.
8. **Jest proof [C34].** Add one unit test that would load the adapter, using `jest.mock` for the adapter modules, to prove the pattern works in this repo's Jest config. Report the Jest version and config.
9. **Config.** Add the keys in `02-ARCHITECTURE.md` to `configuration.ts`, `app-config.service.ts`, `env.validation.ts` and all three env example files (placeholders only). Rules:
   - All optional when `CONCORDIUM_ENABLED` is not `true`.
   - When `true`: all required; `CONCORDIUM_NETWORK` must equal the testnet ID; A must differ from B; `CONCORDIUM_MAX_TIMEOUT_SECONDS` integer > 5 [C20].
   - Nothing reads `process.env` directly.
10. **Adapter skeletons.** Create `src/concordium/` with the module, `concordium-client.adapter.ts`, `facilitator.adapter.ts`, `registry.service.ts` as typed skeletons (no wiring into x402 yet). The module is imported only when enabled. Research the exact SDK calls needed for: account info + balance, RegisterData build/sign/submit, waiting for finalization, reading a tx by hash. Write the findings (function names, file in `node_modules` where you found them) in your report.
11. **Key format.** From the web-sdk source and the Concordium docs, find what `buildBasicAccountSigner` expects and what the Concordium Wallet for Web key export contains. Report the conversion Daniel needs, if any.
12. **[HUMAN] accounts.** Daniel, in Concordium Wallet for Web on **testnet**:
    - Create three accounts: A (SiteLenz), B (sponsor), C (demo buyer).
    - On EACH, click Activity > Request CCD **before** anything is sent to it. The faucet works once per account and only with no incoming transactions [C27].
    - Optionally a fourth account D as a spare (faucet, then hold).
    - Export keys for A and B into the local `.env` (never commit). Keep C's key for the MCP client only.
    - Send the agent the three addresses (not keys).
13. Run the smoke script again with A and B set. Report balances.

## Done when
- All checks in `06-TESTING.md` P1 pass.
- Report includes: baseline files, GET probe findings, Node versions, dependency tree for `@x402/core` and `@concordium/web-sdk`, module resolution result, Jest result, SDK call research, key format, balances.
- Proposed commit message for the code changes (separate from steps 1 and 2).
