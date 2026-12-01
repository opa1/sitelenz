# P4 - Provable reports (3 to 4 Dec) - F3

Prerequisite: P3 approved (token id known).

**Status, 1 Dec 2026:** steps 1 to 7 are implemented and pass in Jest; step 8 (live) is not done.

## Steps
1. **Hashing.** `report-hash.service.ts`: RFC 8785 via `canonicalize` [C40], SHA-256, lowercase hex. Input: the exact `result` object returned by `GET .../:id/result`, minus any `proof` block. Unit tests with fixed vectors. Handle the Jest/ESM issue by keeping `canonicalize` behind the service and mocking or adapting it in tests; report which.
2. **Migration.** Additive: `reportHash`, `anchorTxHash`, `anchorStatus`, `anchoredAt`.
3. **Queue.** New BullMQ queue `report-anchor`. Enqueue after `completeJob` (`base-analyze.processor.ts:113` [C73], confirm line) has committed, only when enabled. A failure to enqueue is logged, never thrown into the job.
4. **Processor.** Load result, hash, payload `sitelenz:v1:<hash>` (no job id), assert byte length < 256 [C59, C60], RegisterData signed by A via the client adapter, wait for finalization, store tx hash, `anchored`. Retries with backoff; final `failed`. Lock duration suited to a 60 s wait.
5. **Proof block** (the only link from a report to its anchor transaction). Result responses include `proof: { reportHash, anchorStatus, anchorTxHash, explorerUrl, agent: { tokenId, registry: "<12802,0>", network } }` when the job has one. Old jobs: no block. Check this does not break existing response tests or the ai-summary flow.
6. **Endpoints (free, not x402).** `GET /v1/proofs/:analyzeJobId` and `POST /v1/proofs/verify`. Logic in `02-ARCHITECTURE.md`; `POST` takes the anchor transaction from the submitted proof block. Read the tx by hash from the node through the adapter; check sender A; check the agent is Active and owned by A via the registry service (cached). Rate-limit like other free routes. Swagger docs, including the public hashing rule.
7. **Tests.** Mocked adapters: valid, tampered, wrong sender, inactive agent, anchor pending, anchor failed.
8. **Live.** On staging, a paid Concordium job gets anchored; verify returns true; tamper returns false. Record tx and fee.
