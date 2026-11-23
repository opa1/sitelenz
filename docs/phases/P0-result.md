# P0 - Audit result (done)

The P0 report from Daniel's session is the source for `00-CONTEXT.md` and ledger items C70 to C79.

Two P0 conclusions are overturned by later verification:
1. "x402 must be upgraded to 2.32 together": false. `@x402/concordium@2.24.0` exists for `@x402/core ~2.24.0` [C30].
2. "ESM-only SDK and canonicalize are a build blocker": false at runtime (Node 22.23, 24.22 `require()` works [C33]); true for Jest [C34].

P0 live findings that stand: testnet registry `<12802,0>`, CIS-8 `<12801,0>`, hosted MCP defaults to mainnet [C48, C49].
