# 08 - What v1 got wrong

| # | v1 said | Truth | Source |
|---|---|---|---|
| 1 | No sponsor design; one SiteLenz account | SiteLenz must run the facilitator and sponsor every payer's fee from a CCD float. Spec forbids sponsor = recipient, so two accounts (A payTo, B feePayer). | [C15, C18, C29a] |
| 2 | "The caller never holds CCD" | The caller never pays fees. The caller still needs the payment asset, which on testnet is CCD. | [C26, C27] |
| 3 | Prefer USDR | Test USDR availability is unverified. CCD on testnet; USDR at go-live. | [C24-C26] |
| 4 | Pack path `docs/concordium/` | `docs/` | [C77] |
| 5 | Card served by `src/well-known/` | `src/discovery/discovery.controller.ts`, from a constant | [C72] |
| 6 | Hosted registry MCP is testnet-configured | Defaults to mainnet; pass `network: testnet` | [C48] |
| 7 | Card listed MCP and A2A entries | Not required. Only list endpoints that really exist. | [C51] |
| 8 | Card bytes "static"; nothing about how the hash is taken | Hash is over the raw HTTP body. Serve the committed file byte for byte; check compression. | [C43] |
| 9 | (P0, accepted by me) x402 must be upgraded 2.24 to 2.32 | False. `@x402/concordium@2.24.0` exists for core 2.24. No upgrade, Algorand path untouched. | [C30] |
| 10 | (P0, accepted by me) ESM-only SDK blocks a CommonJS app | Runtime is fine: `require()` works on Node 22.23 and 24.22. The real problem is Jest, which cannot load it. Fix: adapters + mocks + plain-Node smoke. | [C33, C34] |
| 11 | Heavy-queue priority for verified agents | Dropped. Rate limit only; less risk to the existing concurrency gate. | - |
| 12 | Facilitator not specified | In-process with the official facilitator scheme. Sponsor balance is not checked by the package, so `/health` does it. | [C22, C36] |
| 13 | Settlement timing not mentioned | Waits for finality, about 10 s, up to 60 s. Timeouts must be checked. | [C19] |
| 14 | Eligibility assumed | "Start from an agent you already run" is a stated rule; SiteLenz fit is unconfirmed. | [C6, C7] |
| 15 | Decision prompt said paying in CCD contradicts the pitch | Wrong. The pitch is about fee tokens. | [C57] |

Items v1 had right and still stand: dates, deadline, judging, submission list, components, testnet registry addresses, Register Data use, MCP SDK, additive design, flag, staging, guardrails on secrets and migrations.
