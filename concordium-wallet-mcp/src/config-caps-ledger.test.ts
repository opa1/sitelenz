import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { checkCaps } from './caps.js';
import {
  defaultDataDir,
  formatCcd,
  loadConfig,
  NETWORKS,
  parseCcd,
} from './config.js';
import { Ledger, utcDay } from './ledger.js';
import { ADDR_BUYER, tempDir, TEST_KEY } from './testkit.js';

const base = { CCD_ACCOUNT: ADDR_BUYER, CCD_KEY: TEST_KEY };

test('defaults: testnet, caps 10/50/200 CCD, verified agents only', () => {
  const result = loadConfig(base);
  assert.ok(result.ok);
  const { config } = result;
  assert.equal(config.network, 'testnet');
  assert.equal(config.perCall, 10_000_000n);
  assert.equal(config.daily, 50_000_000n);
  assert.equal(config.total, 200_000_000n);
  assert.equal(config.onlyVerified, true);
});

test('unsubstituted or empty settings count as unset', () => {
  const result = loadConfig({
    ...base,
    CCD_NETWORK: '${user_config.network}',
    CCD_CAP_DAILY: '',
  });
  assert.ok(result.ok);
  assert.equal(result.config.network, 'testnet');
  assert.equal(result.config.daily, 50_000_000n);
});

test('network switch: node, registry network id and explorer follow the setting', () => {
  const testnet = loadConfig({ ...base, CCD_NETWORK: 'testnet' });
  const mainnet = loadConfig({ ...base, CCD_NETWORK: 'mainnet' });
  assert.ok(testnet.ok && mainnet.ok);
  assert.equal(testnet.config.networkId, NETWORKS.testnet.id);
  assert.equal(mainnet.config.networkId, NETWORKS.mainnet.id);
  assert.equal(testnet.config.grpcHost, 'grpc.testnet.concordium.com');
  assert.equal(mainnet.config.grpcHost, 'grpc.mainnet.concordium.software');
  assert.equal(testnet.config.explorer, 'https://ccdexplorer.io/testnet');
  assert.equal(mainnet.config.explorer, 'https://ccdexplorer.io/mainnet');
});

test('bad settings are named, and the key is never quoted', () => {
  const badKey = 'not-a-key-but-secret-looking-text';
  const result = loadConfig({
    CCD_ACCOUNT: 'short',
    CCD_KEY: badKey,
    CCD_NETWORK: 'devnet',
    CCD_CAP_PER_CALL: '-1',
    CCD_CAP_DAILY: '1.1234567',
    CCD_CAP_TOTAL: 'abc',
  });
  assert.ok(!result.ok);
  const text = result.errors.join('\n');
  assert.match(text, /account address is not a valid address/);
  assert.match(text, /Private key must be 64 hexadecimal characters/);
  assert.match(text, /Network must be/);
  assert.match(text, /Per-call cap/);
  assert.match(text, /Daily cap/);
  assert.match(text, /Total cap/);
  assert.ok(!text.includes(badKey));
});

test('caps must be ordered and above zero', () => {
  const wrongOrder = loadConfig({ ...base, CCD_CAP_PER_CALL: '60' });
  assert.ok(!wrongOrder.ok);
  assert.match(
    wrongOrder.errors.join(),
    /Per-call cap cannot be higher than the daily cap/,
  );
  const dailyOverTotal = loadConfig({ ...base, CCD_CAP_DAILY: '300' });
  assert.ok(!dailyOverTotal.ok);
  assert.match(
    dailyOverTotal.errors.join(),
    /Daily cap cannot be higher than the total cap/,
  );
  assert.ok(!loadConfig({ ...base, CCD_CAP_PER_CALL: '0' }).ok);
});

test('CCD amounts: six decimals, round trip', () => {
  assert.equal(parseCcd('0.788', 'x'), 788_000n);
  assert.equal(parseCcd('12', 'x'), 12_000_000n);
  assert.equal(formatCcd(788_000n), '0.788');
  assert.equal(formatCcd(13_790_000n), '13.79');
  assert.equal(formatCcd(5_000_000n), '5');
});

test('the data folder is the OS user data folder, outside the bundle', () => {
  assert.match(
    defaultDataDir(
      'win32',
      { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' },
      'C:\\Users\\a',
    ),
    /ccd-pay$/,
  );
  assert.match(
    defaultDataDir('darwin', {}, '/Users/a'),
    /Library[\\/]Application Support[\\/]ccd-pay$/,
  );
});

// ---- caps ----

const caps = { perCall: 10_000_000n, daily: 50_000_000n, total: 200_000_000n };
const none = { today: 0n, total: 0n };

test('caps: a payment inside all three is allowed, up to the exact limit', () => {
  assert.equal(checkCaps(10_000_000n, caps, none, 0n), null);
});

test('caps: per-call refusal names the amounts', () => {
  const refusal = checkCaps(10_000_001n, caps, none, 0n);
  assert.equal(refusal?.code, 'per_call_cap');
  assert.match(
    refusal.message,
    /10\.000001 CCD, above the per-call cap of 10 CCD/,
  );
  assert.match(refusal.message, /Nothing was signed/);
});

test('caps: daily refusal counts what was spent today and what is in flight', () => {
  const refusal = checkCaps(
    5_000_000n,
    caps,
    { today: 42_000_000n, total: 42_000_000n },
    4_000_000n,
  );
  assert.equal(refusal?.code, 'daily_cap');
  assert.match(refusal.message, /daily cap of 50 CCD/);
  assert.match(refusal.message, /already spent 42 CCD, 4 CCD in flight/);
  assert.equal(
    checkCaps(
      5_000_000n,
      caps,
      { today: 42_000_000n, total: 42_000_000n },
      3_000_000n,
    ),
    null,
  );
});

test('caps: total refusal comes after the daily check passes', () => {
  const refusal = checkCaps(
    5_000_000n,
    caps,
    { today: 0n, total: 197_000_000n },
    0n,
  );
  assert.equal(refusal?.code, 'total_cap');
  assert.match(refusal.message, /total cap of 200 CCD/);
});

// ---- ledger ----

const at = (iso: string) => () => new Date(iso);

test('ledger: spend persists across restarts, per network', async () => {
  const dir = tempDir();
  const first = new Ledger(dir, 'testnet', at('2026-12-05T10:00:00Z'));
  await first.record({
    txHash: 'a'.repeat(64),
    amountMicro: '788000',
    payTo: 'p',
    url: 'u',
    status: 'settled',
  });
  const again = new Ledger(dir, 'testnet', at('2026-12-05T11:00:00Z'));
  assert.deepEqual(again.totals(), { today: 788_000n, total: 788_000n });
  // another network has its own file and starts empty
  const other = new Ledger(dir, 'mainnet', at('2026-12-05T11:00:00Z'));
  assert.deepEqual(other.totals(), { today: 0n, total: 0n });
  assert.deepEqual(readdirSync(dir).sort(), ['ledger-testnet.json']);
  await other.record({
    txHash: null,
    amountMicro: '1',
    payTo: 'p',
    url: 'u',
    status: 'unconfirmed',
  });
  assert.deepEqual(readdirSync(dir).sort(), [
    'ledger-mainnet.json',
    'ledger-testnet.json',
  ]);
});

test('ledger: the daily total is the UTC calendar day, the total is everything', async () => {
  const dir = tempDir();
  let now = new Date('2026-12-05T23:59:00Z');
  const ledger = new Ledger(dir, 'testnet', () => now);
  await ledger.record({
    txHash: null,
    amountMicro: '5000000',
    payTo: 'p',
    url: 'u',
    status: 'settled',
  });
  assert.equal(ledger.totals().today, 5_000_000n);
  now = new Date('2026-12-06T00:01:00Z'); // two minutes later, a new UTC day
  assert.equal(ledger.totals().today, 0n);
  assert.equal(ledger.totals().total, 5_000_000n);
  await ledger.record({
    txHash: null,
    amountMicro: '2000000',
    payTo: 'p',
    url: 'u',
    status: 'unconfirmed',
  });
  assert.deepEqual(ledger.totals(), { today: 2_000_000n, total: 7_000_000n });
  assert.equal(utcDay('2026-12-05T23:59:59.999Z'), '2026-12-05');
  // a time zone offset does not move the day
  assert.equal(utcDay('2026-12-06T01:30:00+03:00'), '2026-12-05');
});

test('ledger: writes are atomic: no temporary file is left, the file is valid JSON', async () => {
  const dir = tempDir();
  const ledger = new Ledger(dir, 'testnet');
  for (let i = 0; i < 5; i++) {
    await ledger.record({
      txHash: null,
      amountMicro: '1',
      payTo: 'p',
      url: 'u',
      status: 'settled',
    });
  }
  assert.deepEqual(readdirSync(dir), ['ledger-testnet.json']);
  const parsed = JSON.parse(
    (await import('node:fs')).readFileSync(ledger.file, 'utf8'),
  );
  assert.equal(parsed.entries.length, 5);
  assert.equal(parsed.version, 1);
});

test('ledger: concurrent records are all kept', async () => {
  const ledger = new Ledger(tempDir(), 'testnet');
  await Promise.all(
    Array.from({ length: 20 }, () =>
      ledger.record({
        txHash: null,
        amountMicro: '10',
        payTo: 'p',
        url: 'u',
        status: 'settled',
      }),
    ),
  );
  assert.equal(
    new Ledger(join(ledger.file, '..'), 'testnet').totals().total,
    200n,
  );
});

test('ledger: an unreadable or foreign file is an error, never a fresh start', () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'ledger-testnet.json'), '{ not json');
  assert.throws(() => new Ledger(dir, 'testnet'), /cannot be read/);
  const dir2 = tempDir();
  writeFileSync(
    join(dir2, 'ledger-testnet.json'),
    JSON.stringify({
      version: 1,
      network: 'mainnet',
      startedAt: 'x',
      entries: [],
    }),
  );
  assert.throws(() => new Ledger(dir2, 'testnet'), /not a ledger for testnet/);
  assert.ok(existsSync(join(dir2, 'ledger-testnet.json')));
});
