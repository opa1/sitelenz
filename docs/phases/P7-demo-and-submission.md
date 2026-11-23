# P7 - Docs, demo, submission (6 to 8 Dec) - F6

1. Discovery: replace hardcoded prices in `discovery.controller.ts` with catalog prices [C72]; add Concordium sections to `/llms.txt`, `/.well-known/x402`, `mcp.json` (if D1 = B), Swagger, README. `agent.json` unchanged. Flag off: production discovery output unchanged except the price fix; show Daniel the diff.
2. README: architecture diagram, the two-account sponsor design, hashing rule, verify endpoints, MCP setup, testnet quickstart, honest limits (testnet identities [C63], self-hosted facilitator [C29a]).
3. Fresh-clone test of the quickstart.
4. **[HUMAN]** Video, under 3:00. Suggested flow:
   - 0:00 problem.
   - 0:20 MCP client checks SiteLenz's badge and agentWallet.
   - 0:45 pays on Concordium, zero fee, explorer link.
   - 1:30 report with proof; verify true; tamper false.
   - 2:15 Algorand still live; go-live plan.
5. **[HUMAN]** Submission [C4]: description, public repo link, video, CCDExplorer link (registration tx or agent), go-live plan from `05-ROADMAP.md`. Submit on 8 Dec; the platform locks at the deadline [C1].
6. Merge and production deploy only if Daniel approves; flag stays off in production.
