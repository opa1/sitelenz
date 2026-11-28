# P6 - Identity tiers (4 to 5 Dec) - F5. First to cut.

> **Cut on 28 Nov 2026.** Not scheduled. Only payer recording remains, in P2. Kept for reference.

1. Read `check_account_badges` schema from `agent-card/registry-tools.json` [C55]. If its output cannot tell "owns an Active agent with a valid badge", fall back to `agents_by_owner` + `check_badge`. Report which.
2. `caller-tier.service.ts`: payer > tier (`verified_agent` | `identity_backed` | `other`), cached `IDENTITY_CACHE_TTL_SECONDS`, hard timeout (e.g. 1.5 s), timeout or error > `identity_backed`.
3. Hook between verify and settle (left in P2). Apply the tier's rate limit there. If the call is refused, do not settle [guardrail 13] and return the same 429 shape the app uses today.
4. Additive migration: `callerTier`. Show it in the report.
5. Existing throttler is in-memory [C74]. Do not replace it. Add the tier limit as a separate check on paid routes only.
6. Tests with mocks: three tiers, timeout fallback, refused call never settles, Algorand unchanged.
7. Live: Account C (no agent) gets `identity_backed`. For `verified_agent`, use spare account D: **[HUMAN]** register a minimal test agent owned by D (same flow as P3, its own card file), then pay from D. Do not use A as a payer: whether a transfer from A to A is accepted is UNVERIFIED. Note in the demo that testnet identities are not really verified [C63].
