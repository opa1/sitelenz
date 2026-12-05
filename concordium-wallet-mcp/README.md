# CCD Pay: a Concordium wallet for AI agents

## Install

Download `ccd-pay.mcpb` from the release page: **https://github.com/opa1/sitelenz/releases/tag/ccd-pay-v0.1.0**

SHA-256 of `ccd-pay.mcpb` (version 0.1.0): `896b689b9759eb0a05ccbfe47c867d3535477a940ac9c45ffff8d10944dfacf1`

Check it before installing: `shasum -a 256 ccd-pay.mcpb` (macOS) or `Get-FileHash ccd-pay.mcpb -Algorithm SHA256` (Windows PowerShell). Then double-click the file, or in Claude Desktop open Settings, Extensions, Advanced settings, Install Extension. Settings, security advice and the limits of this version are below. **Testnet only: use a new, dedicated wallet funded with little.**

CCD Pay is a Claude Desktop extension (`.mcpb`) that lets Claude pay for [x402](https://www.x402.org) APIs in CCD from a Concordium wallet **you** control, inside limits you set. It checks who is being paid before it signs, refuses anything over your caps, and keeps a local record of what it has spent.

> **Status: tested on Concordium testnet only.** Mainnet can be selected in the settings, but it has not been tested, and it uses real money. See [What is and is not verified](#what-is-and-is-not-verified).

This is a standalone package. It shares no code with the SiteLenz API (`src/`) or the SiteLenz MCP server (`mcp-server/`); the payment and registry approach was copied from the latter and adapted.

## The three tools

| Tool | What it does |
|---|---|
| `wallet_status` | The network, the wallet's public address and balance, the three caps, what has been spent today (UTC) and in total, and what is left. Never the key. |
| `check_payee` | Asks the [Concordium Agent Registry](https://agent-registry-mcp.concordium.com/mcp) whether an address owns a registered, **Active** agent with a **valid badge** whose payment wallet is that address. Returns the agent id, owner, wallet match, each badge check and a one-line verdict. Free. |
| `x402_fetch` | Makes an HTTP request (`url`, `method`, `headers`, `body`). Any answer other than 402 is returned as it is, so free calls work. On a 402 it finds the **CCD** offer for the configured network, checks the payee and the caps, signs locally, retries with the payment header and returns the response, the status, the transaction hash with a CCDExplorer link, and the amount paid. A `202` with a status token or job id is returned unchanged so you can poll it with a normal free `x402_fetch` call. |

Before it signs anything, `x402_fetch` refuses, with the exact reason, if:

- the 402 does not offer CCD on your network (nothing but CCD is ever paid);
- "only pay verified agents" is on and the payee is not a registered, Active agent with a valid badge (or the registry cannot be reached);
- the amount is above the per-call cap, or would take today's spending above the daily cap, or total spending above the total cap;
- the URL points at a private or internal address.

The spend is written to the ledger only after the server confirms the payment settled. If a payment was sent but its outcome is unknown (the connection dropped, or the server answered 202), it is recorded as **unconfirmed** and counts against all three caps, so it cannot be repeated past a cap.

## Install in Claude Desktop

Download or build `ccd-pay.mcpb` (see [Build](#build)), then either:

1. **Double-click** the file, or
2. In Claude Desktop open **Settings → Extensions → Advanced settings → Install Extension** and choose the file.

Claude Desktop shows the extension's details and a settings form. Fill in the settings below, then enable the extension. (These menu names come from the project brief; they were not checked against a running Claude Desktop.)

## Settings

| Setting | What it is | Default |
|---|---|---|
| Concordium account address | The public address (50 characters) of the wallet to pay from. | required |
| Private key | The account's signing key, **64 hexadecimal characters**. Masked in the form; never shown to Claude. | required |
| Network | `testnet` or `mainnet`. The node, the registry network and the explorer links follow it. | `testnet` |
| Per-call cap (CCD) | The most any one payment may be. | 10 |
| Daily cap (CCD) | The most that may be spent in one UTC calendar day. At least the per-call cap. | 50 |
| Total cap (CCD) | The most that may be spent in all, since the ledger began. At least the daily cap. | 200 |
| Only pay verified agents | On: pay only registered, Active agents with a valid badge. | on |

Caps accept up to six decimals. A setting that is invalid does not stop the extension from loading: every tool answers with what to fix, and never quotes the key.

**The ledger** is one file per network, `ledger-testnet.json` or `ledger-mainnet.json`, in a folder of your own, not in the extension: `%APPDATA%\ccd-pay` on Windows and `~/Library/Application Support/ccd-pay` on macOS. It is written atomically (a temporary file, flushed to disk, then renamed), and a ledger that cannot be read makes payments fail rather than start again at zero. Deleting it resets the caps. Its entries hold the time, amount, payee, the URL without its query string, the transaction hash and whether it was settled or unconfirmed. It never holds the key.

## Security

- **Use a new, dedicated wallet and fund it with little.** Do not use an account that holds anything you cannot afford to lose. A cap is a limit on this extension, not on the account: anyone with the key can spend all of it.
- **What the caps do.** The per-call cap limits one payment, the daily cap limits one UTC day, the total cap limits everything since the ledger began. All three are checked before signing, and money promised to a payment still in flight counts, so two calls at once cannot pass a cap together. Choose a total cap you would accept losing.
- **Where the key lives.** You enter it once, in the extension's settings form (a masked field). Claude Desktop keeps it and passes it to the extension's process as an environment variable (how that is stored on disk is Claude Desktop's matter; I did not verify it). The extension reads it, uses it only to sign, and never writes it to the ledger, to a log, to a tool result or to an error message: everything that leaves the process passes through a redaction step that removes the key in every form it could take, and tests check the output, stdout, stderr and the ledger on success and failure paths. The key is not in the bundle.
- **Private addresses are blocked.** `x402_fetch` refuses `localhost`, private ranges, link-local addresses (including cloud metadata), internal names, and any name that resolves to one of them at connection time. Redirects are never followed: you see the redirect and decide.
- **Only CCD, only the offer you configured.** The signer is given the one approved offer, and the x402 client is configured to allow nothing but CCD on your network and never more than the per-call cap.
- **Prompt injection.** A web page or API can try to make an agent pay. The caps and the payee check are what stand between that and your wallet; keep them tight, and leave "only pay verified agents" on.
- **Sharing a computer.** Anyone who can use your Claude Desktop can spend up to your caps.

## Privacy and network use

The extension has no telemetry. It connects only to: the URLs you ask it to fetch; the Concordium public node (`grpc.testnet.concordium.com`, or `grpc.mainnet.concordium.software` for mainnet) to read your balance and to prepare payments; and the hosted Concordium Agent Registry (`agent-registry-mcp.concordium.com`), to which it sends the address being checked. It stores only the ledger described above, on your computer.

## Create a testnet account and get test CCD

Use a **testnet** account first. Steps, with where each was checked (5 Dec 2026):

1. **Install Concordium Wallet for Web** (a Chromium browser extension), choose **Testnet**, write down the 24-word recovery phrase, and confirm it. [Set up the Concordium Wallet for Web](https://docs.concordium.com/en/mainnet/docs/browser-wallet/setup-browser-wallet.html): verified against the page (seed phrase, "choose whether to connect to Mainnet or Testnet", request an identity from a provider, create an account). The page does not say how testnet identity verification differs; I did not complete it.
2. **Create an account** from the identity, and copy its address (50 characters). Same page: verified.
3. **Request test CCD**: open the account, go to **Activity**, click **Request CCD**. [Request test CCD](https://docs.concordium.com/en/mainnet/tutorials/plt/request-ccd.html): verified against the page, which says the account is credited with 20,000 CCD within a few seconds, **only once per account** and **only if the account has no incoming transactions yet**. (Another Concordium page says 2,000 CCD; four testnet accounts we created on 28 Nov 2026 each held exactly 20,000 CCD after one request.) Request the CCD **before** sending anything to the account.
4. **Export the private key**: Accounts page, click **Export** next to **Private key**, enter your passcode, click **Show private key**, then **Copy account private key**. [Export account private key](https://docs.concordium.com/en/mainnet/technical-reference/wallets/guides/export-account-private-key.html): verified against the page, which says the copied value is "just the key itself" and the exported file is for `concordium-client`. If you export the file instead, the signing key is the `signKey` value in it; that file layout comes from Concordium's docs through a search summary and was not checked against a real export. **This extension needs the 64-hexadecimal-character key of a single-key account**; accounts with several keys or a threshold above one are not supported.
5. Paste the address and the key into the extension's settings.

The testnet explorer is [CCDExplorer](https://ccdexplorer.io/testnet).

## Using it with SiteLenz

[SiteLenz](https://staging.sitelenz.online) is a pay-per-request Website Intelligence API that accepts x402 payments in CCD on Concordium testnet (and USDC on Algorand). Its Concordium wallet is a registered, Active agent with a valid badge (agent 1597), so `check_payee` verifies it and the default settings let you pay it. The shapes below are from `https://staging.sitelenz.online/llms.txt` and the catalog at `/v1/analyze`.

1. **Look at the catalog** (free):
   `x402_fetch` with `{ "url": "https://staging.sitelenz.online/v1/analyze" }`. Each endpoint lists its USD price; `technology` is `$0.002`.
2. **Check who you would pay** (free):
   `check_payee` with `{ "address": "3xjMmJCvqp72WHKm5wfthLKAbPQPzj5QortDKCZPvskJVRy1ht" }`: expect "Verified: this address owns agent #1597 …".
3. **Run an analysis** (pays, about 0.788 CCD at the current testnet offer; the offer is checked against your caps first):
   ```json
   {
     "url": "https://staging.sitelenz.online/v1/analyze/technology",
     "method": "POST",
     "body": { "url": "https://example.com" }
   }
   ```
   The body is `{ "url": "<https URL to analyze>", "webhookUrl": "<optional>" }` for every analysis endpoint. The answer carries `analyzeJobId` (`sl_aj_…`), and `payment` gives the transaction hash, a CCDExplorer link and the amount.
4. **Poll the job** (free), with `x402_fetch` and `GET`:
   - `https://staging.sitelenz.online/v1/analyze/technology/<analyzeJobId>` until `status` is `completed` (it is `queued`, `running`, `completed` or `failed`);
   - then `https://staging.sitelenz.online/v1/analyze/technology/<analyzeJobId>/result`.
5. **If the answer to step 3 is a `202`** with `statusToken`, `txHash` and `jobStatusUrl`, the payment was submitted but not yet confirmed. Do **not** pay again. Poll with `GET https://staging.sitelenz.online<jobStatusUrl>` and the header `{ "X-Status-Token": "<statusToken>" }` until it gives the job id, then continue at step 4.
6. **Check the result later** (free): the result carries a `proof` block, and `GET https://staging.sitelenz.online/v1/proofs/<analyzeJobId>` says whether the report matches the hash anchored on Concordium.

**How this pairs with the SiteLenz MCP server.** The SiteLenz MCP server is purpose-built for SiteLenz: named tools for each analysis, waiting for results, and `verify_report`. Its hosted version has no wallet and returns payment quotes for an external signer. CCD Pay is the general wallet: it pays any x402 API in CCD, within your caps, with the payee check. Use CCD Pay to pay and poll over the HTTP API as above, and the SiteLenz MCP server for its free tools (catalog, results, proof verification). CCD Pay does not sign the hosted MCP server's `_meta` payment payloads; it pays HTTP APIs.

## What is and is not verified

Verified (tests run on every build): config validation, the three caps and their exact messages, the ledger (atomic writes, UTC-day totals, per-network files, concurrent writes, an unreadable file), the payee check against registry answers shaped like the real ones, the payment flow against mocked servers (free calls, paid calls, 202, refusals, a lost answer, signing failures, concurrent payments), the network switch, private-address blocking, and that the key does not appear in tool output, stdout, stderr or the ledger, including through the real compiled process.

Verified once by hand: the registry's `check_account_badges` and `get_agent_wallet` answers on testnet and mainnet (the mainnet registry returned zero agents for the SiteLenz account), and that the packed bundle starts, lists three tools and signs a transaction offline.

**Not verified:**

- **No real payment has been made by this extension.** The payment path is tested with mocks; a live test against SiteLenz staging is still to be done.
- **Mainnet.** Not tested. The mainnet node host (`grpc.mainnet.concordium.software:20000`) accepted a TCP connection, but I found no official Concordium page listing it; the CCDExplorer mainnet link pattern is assumed to match the testnet one.
- **Claude Desktop behaviour:** the install menu names, how settings are stored, and the Node version Claude Desktop runs (the manifest asks for Node 22 or newer; if Claude Desktop ships an older one it may refuse to install).
- **Payees that are not their own owner.** The registry can only be searched by owner account. A payment wallet that differs from its agent's owner cannot be found and is reported as not registered.
- **The format of the exported key file** (see step 4 above).
- **Dependency versions.** `@x402/*` are pinned to 2.24.0, the version used and tested in this repository; newer versions exist and were not tried.

## Build

```
cd concordium-wallet-mcp
npm ci
npm test          # build and run all tests
npm run bundle    # compile, stage, validate, pack, unpack and scan
```

`npm run bundle` writes `releases/ccd-pay.mcpb` using the official CLI, pinned in `package.json` (`@anthropic-ai/mcpb` 2.1.2): `mcpb validate`, then `mcpb pack`. It then unpacks the result and scans every file for private keys and tokens; the build fails if it finds one. The server runs as an ES module under Node, with its production dependencies (including the ESM-only Concordium SDK) bundled in `node_modules` and the browser and source builds of that SDK removed. The icon is drawn by `scripts/make-icon.mjs`.

## Layout

```
manifest.json    the extension manifest (MCPB 0.3)
src/             the server and its tests
scripts/         build-bundle.mjs, make-icon.mjs
icon.png         512x512, generated
releases/        ccd-pay.mcpb (built, not committed)
```
