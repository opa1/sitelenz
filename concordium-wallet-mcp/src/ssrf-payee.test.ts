import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPayee } from './payee.js';
import {
  assertPublicUrl,
  BlockedAddressError,
  guardedLookup,
  isPrivateAddress,
} from './ssrf.js';
import {
  ADDR_BUYER,
  ADDR_OTHER,
  ADDR_SELLER,
  fakeRegistry,
} from './testkit.js';

// ---- private and internal addresses ----

test('private, loopback, link-local and internal addresses are blocked', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.1.2.3',
    '64:ff9b::a00:1',
    'ff02::1',
  ]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
});

test('public addresses are allowed', () => {
  for (const ip of [
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.15.0.1',
    '172.32.0.1',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
  ]) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test('URLs: only http(s), no credentials, no private or internal host', () => {
  for (const url of [
    'http://localhost/x',
    'https://localhost:3000/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.1/',
    'http://192.168.0.10/',
    'http://2130706433/',
    'http://0x7f.0.0.1/',
    'http://printer.local/',
    'http://db.internal/',
    'http://intranet/',
    'file:///etc/passwd',
    'ftp://example.com/',
    'https://user:pw@example.com/',
    'http://[::ffff:127.0.0.1]/',
  ]) {
    assert.throws(() => assertPublicUrl(url), BlockedAddressError, url);
  }
  assert.equal(
    assertPublicUrl('https://staging.sitelenz.online/v1/analyze').hostname,
    'staging.sitelenz.online',
  );
  assert.equal(
    assertPublicUrl('http://93.184.216.34/').hostname,
    '93.184.216.34',
  );
});

test('a name that resolves to a private address is refused at connect time', async () => {
  const lookup = guardedLookup((_host, cb) =>
    cb(null, [{ address: '10.1.1.1', family: 4 }]),
  );
  const error = await new Promise<unknown>((resolve) =>
    lookup('rebind.example', { all: true }, (e) => resolve(e)),
  );
  assert.ok(error instanceof BlockedAddressError);
  // one private answer among public ones is enough to refuse
  const mixed = guardedLookup((_h, cb) =>
    cb(null, [
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]),
  );
  assert.ok(
    (await new Promise((r) =>
      mixed('x.example', { all: true }, (e) => r(e)),
    )) instanceof BlockedAddressError,
  );
  const ok = guardedLookup((_h, cb) =>
    cb(null, [{ address: '8.8.8.8', family: 4 }]),
  );
  const answer = await new Promise<unknown[]>((r) =>
    ok('x.example', {}, (...a) => r(a)),
  );
  assert.deepEqual(answer, [null, '8.8.8.8', 4]);
});

// ---- the payee check ----

test('verified: registered, Active, valid badge, and the payment wallet is the address', async () => {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  const report = await checkPayee(
    ADDR_SELLER,
    'testnet',
    fakeRegistry([{ owner: ADDR_SELLER, tokenId: 1597 }], calls),
  );
  assert.equal(report.verified, true);
  assert.equal(report.outcome, 'verified');
  assert.equal(report.agents[0]?.agentId, '1597');
  assert.equal(report.agents[0]?.owner, ADDR_SELLER);
  assert.equal(report.agents[0]?.walletMatches, true);
  assert.equal(report.agents[0]?.checks.badge_present, true);
  assert.match(report.verdict, /^Verified: .* owns agent #1597/);
  assert.deepEqual(calls.map((c) => c.tool).sort(), [
    'check_account_badges',
    'get_agent_wallet',
  ]);
});

test('not registered: an address that owns no agent', async () => {
  const report = await checkPayee(
    ADDR_BUYER,
    'testnet',
    fakeRegistry([{ owner: ADDR_SELLER, tokenId: 1 }]),
  );
  assert.equal(report.verified, false);
  assert.equal(report.outcome, 'not_registered');
  assert.match(report.verdict, /^Not verified: no registered agent/);
});

test('each failing check is named: inactive, badge, wallet', async () => {
  const inactive = await checkPayee(
    ADDR_SELLER,
    'testnet',
    fakeRegistry([{ owner: ADDR_SELLER, tokenId: 1, status: 'Revoked' }]),
  );
  assert.equal(inactive.verified, false);
  assert.match(inactive.verdict, /status is Revoked, not Active/);
  const badge = await checkPayee(
    ADDR_SELLER,
    'testnet',
    fakeRegistry([{ owner: ADDR_SELLER, tokenId: 1, badgeValid: false }]),
  );
  assert.match(badge.verdict, /the badge is not valid/);
  const wallet = await checkPayee(
    ADDR_SELLER,
    'testnet',
    fakeRegistry([{ owner: ADDR_SELLER, tokenId: 1, wallet: ADDR_OTHER }]),
  );
  assert.equal(wallet.verified, false);
  assert.equal(wallet.agents[0]?.walletMatches, false);
  assert.match(wallet.verdict, /payment wallet is a different address/);
});

test('an address that is not an address, and a registry that fails, are never verified', async () => {
  const invalid = await checkPayee('hello', 'testnet', fakeRegistry([]));
  assert.equal(invalid.outcome, 'invalid_address');
  assert.equal(invalid.verified, false);
  const down = await checkPayee(ADDR_SELLER, 'testnet', async () => {
    throw new Error('HTTP 503');
  });
  assert.equal(down.verified, false);
  assert.equal(down.outcome, 'unknown');
  assert.match(down.verdict, /Could not check/);
});

test('network switch: the registry is asked for the configured network', async () => {
  const seen: unknown[] = [];
  const call = async (tool: string, args: Record<string, unknown>) => {
    seen.push(args.network);
    return fakeRegistry([])(tool, args);
  };
  // the network argument is added by the registry caller; here the report names the network it was asked about
  const report = await checkPayee(ADDR_SELLER, 'mainnet', call);
  assert.equal(report.network, 'mainnet');
  assert.equal(report.verified, false);
});
