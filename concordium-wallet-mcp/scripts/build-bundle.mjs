// Builds releases/ccd-pay.mcpb:
//   1. compile, 2. stage only what runs (compiled server, manifest, icon,
//   production dependencies), 3. validate and pack with the pinned mcpb CLI,
//   4. unpack the result and scan what a user would receive for secrets.
// Run from this folder: npm run bundle
import { execFileSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const stage = join(root, 'build', 'bundle');
const releases = join(root, 'releases');
const output = join(releases, 'ccd-pay.mcpb');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const mcpb = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'mcpb.cmd' : 'mcpb');
const run = (cmd, args, cwd = root) =>
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

// 1. compile
rmSync(join(root, 'dist'), { recursive: true, force: true });
run(npm, ['run', 'build']);

// 2. stage
rmSync(join(root, 'build'), { recursive: true, force: true });
mkdirSync(join(stage, 'server'), { recursive: true });
for (const file of readdirSync(join(root, 'dist'))) {
  // compiled server only: no tests, no test helpers
  if (!file.endsWith('.js') || file.endsWith('.test.js') || file === 'testkit.js') continue;
  cpSync(join(root, 'dist', file), join(stage, 'server', file));
}
for (const file of ['manifest.json', 'icon.png', 'package.json', 'package-lock.json']) {
  cpSync(join(root, file), join(stage, file));
}
// Production dependencies only, none of their install scripts.
run(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], stage);

// Drop what is never run: source maps and type declarations.
function prune(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) prune(path);
    else if (/\.(map|d\.ts|d\.mts|d\.cts)$/.test(name)) rmSync(path);
  }
}
prune(join(stage, 'node_modules'));
// The Concordium packages also ship browser, React Native and source copies
// that a Node server never loads (the largest part of the bundle).
const concordium = join(stage, 'node_modules', '@concordium');
for (const part of ['dapp', 'wallet']) {
  for (const target of ['web', 'react-native']) {
    rmSync(join(concordium, 'rust-bindings', 'lib', part, target), { recursive: true, force: true });
  }
}
rmSync(join(concordium, 'web-sdk', 'lib', 'min'), { recursive: true, force: true });
rmSync(join(concordium, 'web-sdk', 'src'), { recursive: true, force: true });

// 3. validate and pack
run(mcpb, ['validate', join(stage, 'manifest.json')]);
mkdirSync(releases, { recursive: true });
rmSync(output, { force: true });
run(mcpb, ['pack', stage, output]);

// 4. scan what a user would receive
const unpacked = join(root, 'build', 'unpacked');
run(mcpb, ['unpack', output, unpacked]);
const findings = [];
const patterns = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=\s]{100,}-----END/, 'a PEM private key'],
  [/\b(?:private[_-]?key|signKey|secret|CCD_KEY|password)["']?\s*[:=]\s*["']?[0-9a-fA-F]{64}\b/i, 'a 64-hex value assigned to a key-like name'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key id'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, 'a GitHub token'],
  [/\bsk-[A-Za-z0-9_-]{32,}\b/, 'an API secret key'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, 'a Slack token'],
];
const forbiddenFiles = /(^|[\\/])(\.env[^\\/]*|.*\.pem|id_rsa|.*\.export|ledger-.*\.json)$/;
(function scan(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { scan(path); continue; }
    if (forbiddenFiles.test(path)) findings.push(`${path}: a file that must not be bundled`);
    if (statSync(path).size > 5_000_000) continue;
    const text = readFileSync(path, 'latin1');
    for (const [pattern, label] of patterns) {
      if (pattern.test(text)) findings.push(`${path}: looks like ${label}`);
    }
  }
})(unpacked);
if (findings.length) {
  console.error('Secret scan FAILED:\n' + findings.join('\n'));
  process.exit(1);
}
console.log(`Secret scan clean. Bundle: ${output} (${statSync(output).size} bytes)`);
if (!existsSync(output)) process.exit(1);
