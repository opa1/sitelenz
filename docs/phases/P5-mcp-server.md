# P5 - MCP server (5 to 6 Dec) - F4

**Public MVP:** Deploy the HTTP MCP endpoint in `mcp-server/` as a separate Vercel project from `feat/concordium`. It uses the existing staging API for quotes, payment verification, jobs, and reports. The hosted endpoint uses external signed payments. The existing stdio implementation is for developer testing. See the MCP README for deployment. Public deployment and a live external payment through the hosted endpoint are pending.

The selected MCP dependency is pinned to `@modelcontextprotocol/sdk@1.32.2`. The official npm listing identifies this as the maintained v1 package; the TypeScript SDK has since introduced separate v2 server/client packages. Keep the explicit v1 pin for this Option A build unless a deliberate v2 migration is made and tested.

Prerequisite: P4 approved, D1 decided.

## If D1 = Option A (local stdio)

1. `mcp-server/` as its own package (own `package.json`, `tsconfig`, build). No imports from `src/`. ESM is fine here.
2. Research and pin: `@modelcontextprotocol/sdk` (current is 1.32.2 [C39]), `@x402/fetch@2.24.0` [C41], `@x402/concordium@2.24.0` client, `@x402/avm@2.24.0` client (optional Algorand). Read their typings first.
3. Env: `SITELENZ_API_URL`, `CONCORDIUM_ACCOUNT`, `CONCORDIUM_KEY` (or key file path), `CONCORDIUM_GRPC_*`, `MAX_PER_CALL`, `MAX_PER_SESSION` in atomic units. The key is used only to sign locally [guardrail 18].
4. Payment client registers the Concordium client scheme and allows the CCD asset explicitly [C29c]. Before paying, check the offered amount against both caps; refuse above them.
5. Before the first paid call in a session, check SiteLenz's agent: `payTo` equals the agent's `agentWallet` and the badge is valid (hosted registry MCP, testnet). Refuse to pay if not. This is the trust story for the demo.
6. Tools as listed in `01-PRD.md` F4. Paid tools poll status until done (max wait configurable), return result + proof.
7. README with Claude Desktop and Claude Code config snippets.
8. Tests: MCP Inspector lists tools; caps refuse; key never logged.
9. **[HUMAN]** Daniel runs the Claude Desktop demo with Account C.

## If D1 = Option B (hosted)

1. Research `@x402/mcp@2.24.0` [C38] typings first; confirm it works with our resource server instance.
2. Mount a streamable HTTP MCP endpoint on staging at `/mcp`; paid tools wrap the same job services; free tools as above.
3. Add the MCP entry to the card only after it works; that changes the card hash, so redo P3 step 8 with `build_set_agent_uri` [C44].
