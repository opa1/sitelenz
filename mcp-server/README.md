# Hosted staging MCP

Public [connection guide](https://mcp-staging.sitelenz.online/docs) and [MCP endpoint](https://mcp-staging.sitelenz.online/mcp). The guide source is in `docs/guide.md`. Vercel runs `npm run typecheck` and then `npm run build:docs`.

The public endpoint is `https://<deployment-domain>/mcp`. It runs on Vercel and calls the existing SiteLenz staging API. The hosted entry point has no buyer credentials or signing code.

1. After the branch has been reviewed and pushed, import the repository as a separate Vercel project.
2. Set Root Directory to `mcp-server`, Framework Preset to **Other**, and Production Branch to `feat/concordium`. Here, “Production Branch” is Vercel's label for the stable URL of this staging project.
3. Deploy and ensure Deployment Protection permits public access to that URL. Add an optional custom domain, such as `mcp-staging.sitelenz.online`.
4. In a remote MCP client, add the full `https://<deployment-domain>/mcp` URL and call `list_endpoints`.

If the Vercel Git deployment runs Prisma or `nest build`, check **Settings → Build and Deployment → Root Directory**. Set it to `mcp-server` and redeploy. The CLI's `--cwd` option sets the working directory for that CLI run.

Free tools work without a wallet. `list_endpoints` shows each endpoint's CCD amount, including any price floor, next to its USD price; the quote you get from an unpaid call is the same amount. Analysis tools return the API's CCD testnet payment offer to an unsigned caller. An x402 client that supports Concordium can sign the offer and retry the same call with `_meta["x402/payment"]`. SiteLenz verifies payment before starting the job. The client can fetch the result and proof with `get_job` and `get_result`. If payment is still pending, use `get_payment_status` with the original transaction hash and, when provided, the private status token. Keep this token private.

An ordinary MCP client can display the quote. Automatic paid calls require a compatible external signer. The hosted endpoint does not provide checkout or wallet setup.

## Developer testing with stdio

This standalone local MCP server lets Claude discover SiteLenz endpoints, pay for a Concordium testnet analysis, wait for the report, and verify its on-chain proof. It runs over stdio and makes no imports from the NestJS application.

## Build and run

Requirements: Node.js 22 or newer, an Account C Concordium testnet key, and testnet CCD.

```powershell
cd mcp-server
npm install
npm run build
$env:CONCORDIUM_ACCOUNT = "<Account C address>"
$env:CONCORDIUM_KEY = "<64-character hex key>"
node dist/index.js
```

To reuse the ignored root `.env.buyer` file for the local demo account, run `node --env-file=../.env.buyer dist/index.js`; that file's `CONCORDIUM_BUYER_ACCOUNT` and `CONCORDIUM_BUYER_KEY` names are accepted. This starts the MCP server against staging by default.

You can provide `CONCORDIUM_KEY_FILE` instead of `CONCORDIUM_KEY`. `CONCORDIUM_KEY` also accepts a path to a text file containing the 64-character hex key. `CONCORDIUM_BUYER_KEY` and `CONCORDIUM_BUYER_ACCOUNT` are accepted to reuse the existing ignored `.env.buyer` names. Keys stay in this local process and are used only by the Concordium signer. They are not included in requests, logs, MCP tool results, or source control.

## Configuration

| Variable                      | Default                                         | Purpose                                                                                                |
| ----------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `SITELENZ_API_URL`            | `https://staging.sitelenz.online`               | API origin                                                                                             |
| `CONCORDIUM_ACCOUNT`          | required                                        | Local buyer account; `CONCORDIUM_BUYER_ACCOUNT` is accepted for the existing ignored `.env.buyer` file |
| `CONCORDIUM_KEY`              | required*                                       | 64 hex private key or key file path                                                                    |
| `CONCORDIUM_KEY_FILE`         | optional*                                       | Path to the private key file                                                                           |
| `CONCORDIUM_GRPC_HOST`        | `grpc.testnet.concordium.com`                   | Concordium gRPC host                                                                                   |
| `CONCORDIUM_GRPC_PORT`        | `20000`                                         | Concordium gRPC port                                                                                   |
| `CONCORDIUM_GRPC_TLS`         | `true`                                          | Use TLS for gRPC                                                                                       |
| `MAX_PER_CALL_CCD`            | `400`                                           | Maximum CCD (not microCCD) for one signed analysis                                                     |
| `MAX_PER_SESSION_CCD`         | `600`                                           | Maximum reserved CCD across this MCP process                                                           |
| `MAX_WAIT_SECONDS`            | `900`                                           | Maximum wait for an analysis, 1 to 3600 seconds                                                        |
| `POLL_INTERVAL_MS`            | `2500`                                          | Job polling interval, 250 to 30000 ms                                                                  |
| `CONCORDIUM_REGISTRY_MCP_URL` | `https://agent-registry-mcp.concordium.com/mcp` | Hosted registry MCP                                                                                    |

`MAX_PER_CALL_CCD` and `MAX_PER_SESSION_CCD` are enforced before the signer runs. The x402 client also has the explicit Concordium testnet `CCD` asset allowlist and per-call atomic-unit limit. A payment attempt reserves its session allowance before signing; an ambiguous or failed attempt does not restore that allowance.

The server selects only `exact` native CCD on Concordium testnet. Other networks and assets are refused. Before each paid request, the server fetches the unpaid 402 offer, checks the amount, and asks the Agent Registry MCP to validate token 1597's badge and registered agent wallet. The offered `payTo` must equal that wallet. A failed registry check refuses the payment.

The free tools are `list_endpoints`, `get_job`, `get_result`, `verify_report`, and `sitelenz_identity`. The paid tools are `analyze_technology`, `analyze_seo`, `analyze_security`, `analyze_business`, `analyze_performance`, `analyze_ux_accessibility`, `analyze_screenshots`, `analyze_ai_summary`, `analyze_standard`, and `analyze_full`.

Paid tools accept a site URL and optional webhook URL, return the completed report and proof block, and include the payer identity provider statement when the report has one. Paid tools also return the `analyzeJobId`. Use `verify_report` with that job id, or with the full report, to verify it: it compares the report with the on-chain anchor first, waits up to 20 seconds if the anchor is still pending, and then answers `pending` (with the transaction hash) rather than invalid.

## Claude Desktop

Build the package, then add this under `mcpServers` in Claude Desktop's `claude_desktop_config.json`. Replace the path and placeholders locally. Do not put a real private key in a checked-in settings file.

```json
{
  "mcpServers": {
    "sitelenz": {
      "command": "node",
      "args": ["C:/path/to/sitelenz/mcp-server/dist/index.js"],
      "env": {
        "SITELENZ_API_URL": "https://staging.sitelenz.online",
        "CONCORDIUM_ACCOUNT": "<Account C address>",
        "CONCORDIUM_KEY_FILE": "C:/Users/<you>/secrets/sitelenz-account-c.key",
        "MAX_PER_CALL_CCD": "400",
        "MAX_PER_SESSION_CCD": "600"
      }
    }
  }
}
```

## Claude Code

Add this server to Claude Code's user or project MCP settings. Keep any real key in an ignored local environment file or set `CONCORDIUM_KEY_FILE` to a key file outside the repository.

```json
{
  "mcpServers": {
    "sitelenz": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/path/to/sitelenz/mcp-server/dist/index.js"],
      "env": {
        "SITELENZ_API_URL": "https://staging.sitelenz.online",
        "CONCORDIUM_ACCOUNT": "<Account C address>",
        "CONCORDIUM_KEY_FILE": "C:/Users/<you>/secrets/sitelenz-account-c.key",
        "MAX_PER_CALL_CCD": "400",
        "MAX_PER_SESSION_CCD": "600"
      }
    }
  }
}
```

## Inspector and tests

```powershell
npm test
npx @modelcontextprotocol/inspector node dist/index.js
```

The test suite checks the `tools/list` schemas, exact CCD cap enforcement, registry trust refusal before signing, and that the configured key is absent from tool output. Inspector and tool discovery do not sign or send a payment.

## Package research and pinned APIs

- `@modelcontextprotocol/sdk` **1.32.2**, pinned. Its package and official release page publish built-in TypeScript declarations and the stdio `McpServer`/`StdioServerTransport` API. The v1 line is maintained separately from the SDK's newer v2 package split. [npm package](https://www.npmjs.com/package/@modelcontextprotocol/sdk/v/1.32.2) · [official releases](https://github.com/modelcontextprotocol/typescript-sdk/releases)
- `@x402/fetch` **2.24.0**, pinned. Its installed declaration exports `wrapFetchWithPayment` and the `x402Client` types from `@x402/core/client`. [package](https://www.npmjs.com/package/@x402/fetch/v/2.24.0)
- `@x402/concordium` **2.24.0**, pinned. Its installed declaration exports `ExactConcordiumScheme` from `@x402/concordium/exact/client`; the constructor takes an account address plus local signer and accepts `grpcUrl` and `useTls` options. [package](https://www.npmjs.com/package/@x402/concordium/v/2.24.0)

The Concordium type declarations were inspected under `node_modules/@x402/concordium/dist/esm/exact/client/index.d.mts` and `node_modules/@x402/concordium/dist/esm/signer-C4ReoBLp.d.mts`; the fetch and spend-control declarations were inspected under `node_modules/@x402/fetch/dist/esm/index.d.mts` and `node_modules/@x402/core/dist/esm/x402Client-DkVHeSBW.d.mts`. The implementation explicitly allows `{ network: "ccd:4221332d34e1694168c2a0c0b3fd0f27", asset: "CCD" }` and sets an atomic-unit cap.
