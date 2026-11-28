#!/usr/bin/env node
/**
 * Demo buyer: pays a SiteLenz endpoint in test CCD on Concordium testnet with
 * @x402/fetch, and reports what moved on chain.
 *
 * Without --pay it only reads: it shows the Concordium option and the balances.
 * With --pay it SPENDS TEST CCD from the buyer account, once per endpoint. It
 * never retries a paid request, stops at the first failure and never prints the
 * key.
 *
 * Put the buyer's settings in .env.buyer (gitignored; the API never reads it):
 *   CONCORDIUM_BUYER_ACCOUNT=<Account C address>
 *   CONCORDIUM_BUYER_KEY=<Account C private key, 64 hex>
 *   SITELENZ_API=http://localhost:3002            # optional
 *
 * Usage:
 *   node --env-file=.env.buyer scripts/concordium-pay-demo.mjs technology
 *   node --env-file=.env.buyer scripts/concordium-pay-demo.mjs --pay technology screenshots standard
 *   ... --url=https://example.com                  # site to analyze
 */
import {
  AccountAddress,
  buildBasicAccountSigner,
  TransactionHash,
} from '@concordium/web-sdk';
import {
  ConcordiumGRPCNodeClient,
  credentials,
} from '@concordium/web-sdk/nodejs';
import { ExactConcordiumScheme } from '@x402/concordium/exact/client';
import {
  decodePaymentResponseHeader,
  wrapFetchWithPayment,
  x402Client,
} from '@x402/fetch';

// Testnet only. No other network is registered, so nothing else can be paid.
const NETWORK = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
/**
 * The client refuses to sign a payment above this (400 CCD). The dearest
 * endpoint, full ($0.80), is 315.2 CCD at 394 CCD per USD.
 */
const MAX_MICRO_CCD_PER_PAYMENT = '400000000';

const args = process.argv.slice(2);
const pay = args.includes('--pay');
const site =
  args.find((a) => a.startsWith('--url='))?.slice('--url='.length) ??
  'https://example.com';
const endpoints = args.filter((a) => !a.startsWith('--'));

const api = (process.env.SITELENZ_API || 'http://localhost:3002').replace(
  /\/+$/,
  '',
);
const buyer = process.env.CONCORDIUM_BUYER_ACCOUNT;
const key = process.env.CONCORDIUM_BUYER_KEY;

const redact = (text) =>
  key ? String(text).split(key).join('[redacted]') : String(text);
const ccd = (micro) => `${Number(micro) / 1e6} CCD`;

const grpc = new ConcordiumGRPCNodeClient(
  'grpc.testnet.concordium.com',
  20000,
  credentials.createSsl(),
);
const balance = async (address) =>
  (await grpc.getAccountInfo(AccountAddress.fromBase58(address))).accountAmount
    .microCcdAmount;

async function concordiumOption(endpoint) {
  const response = await fetch(`${api}/v1/analyze/${endpoint}`, {
    method: 'POST',
  });
  if (response.status !== 402) {
    throw new Error(`${endpoint}: expected 402, got ${response.status}`);
  }
  const option = (await response.json()).accepts.find(
    (a) => a.network === NETWORK,
  );
  if (!option) {
    throw new Error(
      `${endpoint}: no Concordium option. Is CONCORDIUM_ENABLED=true on the server?`,
    );
  }
  return option;
}

async function payOnce(endpoint, option, paidFetch) {
  const accounts = [buyer, option.extra.feePayer, option.payTo];
  const before = await Promise.all(accounts.map(balance));

  const startedAt = Date.now();
  const response = await paidFetch(`${api}/v1/analyze/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: site }),
  });
  const elapsed = Date.now() - startedAt;
  const text = await response.text();
  const receiptHeader = response.headers.get('payment-response');
  if (response.status === 202) {
    const pending = JSON.parse(text);
    // The token is shown once and is the only way to the job id: print it for
    // the buyer, who is the person running this script.
    const next = pending.statusToken
      ? `curl -H "X-Status-Token: ${pending.statusToken}" ${api}${pending.jobStatusUrl}`
      : `check ${api}${pending.statusUrl}`;
    throw new Error(
      `${endpoint}: payment submitted but not confirmed. Do NOT pay again; ${next}`,
    );
  }
  if (!response.ok || !receiptHeader) {
    throw new Error(
      `${endpoint}: HTTP ${response.status} after ${elapsed} ms: ${text.slice(0, 400)}`,
    );
  }
  const receipt = decodePaymentResponseHeader(receiptHeader);
  const job = JSON.parse(text);
  console.log(`  request        HTTP ${response.status} in ${elapsed} ms`);
  console.log(`  job            ${job.analyzeJobId} (${job.status})`);
  console.log(`  tx hash        ${receipt.transaction}`);
  console.log(
    `  explorer       https://ccdexplorer.io/testnet/transaction/${receipt.transaction}`,
  );
  console.log(`  payer          ${receipt.payer}`);

  const status = await grpc.getBlockItemStatus(
    TransactionHash.fromHexString(receipt.transaction),
  );
  const summary = status.outcome?.summary;
  const after = await Promise.all(accounts.map(balance));
  const [buyerChange, sponsorChange, payToChange] = after.map(
    (value, i) => value - before[i],
  );
  console.log(`  chain status   ${status.status}, ${summary?.transactionType}`);
  console.log(
    `  fee (sponsor)  ${ccd(summary?.sponsor?.cost?.microCcdAmount)}`,
  );
  console.log(`  buyer change   ${ccd(buyerChange)}`);
  console.log(`  sponsor change ${ccd(sponsorChange)}`);
  console.log(`  payTo change   ${ccd(payToChange)}`);

  const price = BigInt(option.amount);
  const expected = receipt.payer === buyer && buyerChange === -price;
  console.log(
    `  buyer paid the price only: ${expected && payToChange === price}`,
  );
  if (!expected) throw new Error(`${endpoint}: unexpected payer or amount`);
}

async function main() {
  if (!buyer) throw new Error('CONCORDIUM_BUYER_ACCOUNT is not set');
  if (pay && !/^[0-9a-fA-F]{64}$/.test(key ?? '')) {
    throw new Error(
      'CONCORDIUM_BUYER_KEY is missing or not 64 hex characters (value not shown)',
    );
  }
  if (endpoints.length === 0) {
    throw new Error('Name at least one endpoint, for example: technology');
  }
  console.log(`api    ${api}`);
  console.log(`buyer  ${buyer} (${ccd(await balance(buyer))})`);

  const paidFetch = pay
    ? wrapFetchWithPayment(
        fetch,
        x402Client.fromConfig({
          schemes: [
            {
              network: NETWORK,
              client: new ExactConcordiumScheme({
                accountAddress: AccountAddress.fromBase58(buyer),
                signer: buildBasicAccountSigner(key),
              }),
            },
          ],
          // CCD is not a default asset of the package, so allow it explicitly.
          spendControls: {
            allowedAssets: [
              {
                network: NETWORK,
                asset: 'CCD',
                maxAmountPerPayment: MAX_MICRO_CCD_PER_PAYMENT,
              },
            ],
          },
        }),
      )
    : undefined;

  for (const endpoint of endpoints) {
    const option = await concordiumOption(endpoint);
    console.log(`\n${endpoint}`);
    console.log(`  price          ${ccd(option.amount)} (${option.amount})`);
    console.log(`  payTo          ${option.payTo}`);
    console.log(`  fee payer      ${option.extra.feePayer}`);
    if (pay) await payOnce(endpoint, option, paidFetch);
  }
  if (!pay) console.log('\nRead only. Nothing was paid. Re-run with --pay.');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`demo failed: ${redact(err?.message ?? err)}`);
    process.exit(1);
  });
