<h2 id="connect">Connect your client</h2>

Add the endpoint above as a remote MCP server using **Streamable HTTP**. The public tools do not require an API key or a wallet.

### Codex CLI

```sh
codex mcp add sitelenz-staging --url https://mcp-staging.sitelenz.online/mcp
```

### Claude Code

```sh
claude mcp add --transport http sitelenz-staging https://mcp-staging.sitelenz.online/mcp
```

<h2 id="quickstart">Try a free call</h2>

Once connected, ask your client:

> Use the SiteLenz `list_endpoints` tool. Show the available analysis types and their advertised prices.

Then ask it to call `sitelenz_identity` to check the status and badge of SiteLenz’s Concordium testnet agent, token **1597**.

<h2 id="tools">Tool reference</h2>

| Free tool | Arguments | Result |
| --- | --- | --- |
| `list_endpoints` | None | Analysis types and prices. Each endpoint lists its USD price and, under `concordium`, the CCD amount the offer asks (in microCCD and CCD), price floor included |
| `sitelenz_identity` | None | Registry entry, wallet, and badge |
| `get_job` | `endpoint`, `analyzeJobId` | Analysis job status |
| `get_result` | `endpoint`, `analyzeJobId` | Completed report and proof, when available |
| `get_payment_status` | `txHash`, optional `statusToken` | Payment status and, with the original token, the job ID when available |
| `verify_report` | `analyzeJobId` or `report` | Verification result. A pending anchor is waited for (up to 20 s), then returned as `pending` with its transaction hash; never as invalid |

Each analysis tool takes a single `url` argument containing an HTTPS URL. Pass the endpoint name in the right column to `get_job` and `get_result`.

| Analysis tool | Endpoint name |
| --- | --- |
| `analyze_technology` | `technology` |
| `analyze_seo` | `seo` |
| `analyze_security` | `security` |
| `analyze_business` | `business` |
| `analyze_performance` | `performance` |
| `analyze_ux_accessibility` | `ux-accessibility` |
| `analyze_screenshots` | `screenshots` |
| `analyze_ai_summary` | `ai-summary` |
| `analyze_standard` | `standard` |
| `analyze_full` | `full` |

<h2 id="payments">Run a paid analysis</h2>

1. Call an analysis tool without payment to get a quote. The quote appears in `structuredContent` with `isError: true`, which signals that payment is required.
2. Use a client with a Concordium testnet x402 v2 signer. Review the recipient and quoted amount in `accepts`. The amount is in microCCD and is the amount that will be checked: if the deployment has a price floor (`CONCORDIUM_MIN_PRICE_USD`), the quote is already raised to it, and `list_endpoints` shows the same figure. A cheap endpoint can therefore cost more CCD than its USD price suggests. **1 CCD equals 1,000,000 microCCD.**
3. Sign the offer externally and retry the same tool call with the payment payload in `params._meta["x402/payment"]`. Keep your wallet key and recovery phrase in your wallet.
4. Use `get_job` and `get_result` with the returned job ID. If the payment is pending, call `get_payment_status` with the transaction hash and the original status token if provided. Check its status before submitting another payment.

Regular MCP clients can request a quote. Completing a paid call requires a compatible signer. This deployment uses **Concordium testnet CCD**.

<h2 id="troubleshooting">Troubleshooting</h2>

**The endpoint shows “Method Not Allowed” in my browser.** Use an MCP client to connect to `/mcp`. The endpoint expects a POST request.

**My client returns a quote instead of a report.** Check whether the client can sign and attach a Concordium x402 payment.

**My report proof is pending.** `verify_report` waits up to 20 seconds for the anchor and then answers `status: "pending"` with the transaction hash. Call it again with the same job id a few seconds later.
