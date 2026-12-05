import { homedir } from 'node:os';
import { join } from 'node:path';

export type NetworkName = 'testnet' | 'mainnet';

export const NETWORKS: Record<
  NetworkName,
  { id: string; grpcHost: string; explorer: string }
> = {
  testnet: {
    id: 'ccd:4221332d34e1694168c2a0c0b3fd0f27',
    grpcHost: 'grpc.testnet.concordium.com',
    explorer: 'https://ccdexplorer.io/testnet',
  },
  mainnet: {
    id: 'ccd:9dd9ca4d19e9393877d2c44b70f89acb',
    grpcHost: 'grpc.mainnet.concordium.software',
    explorer: 'https://ccdexplorer.io/mainnet',
  },
};

export const CCD_ASSET = 'CCD';
export const DEFAULT_REGISTRY_URL =
  'https://agent-registry-mcp.concordium.com/mcp';

export type Config = {
  network: NetworkName;
  networkId: string;
  account: string;
  key: string;
  /** Caps in micro-CCD. */
  perCall: bigint;
  daily: bigint;
  total: bigint;
  onlyVerified: boolean;
  /** On: a payment needs the user's approval of the exact amount and payee. */
  askBeforePay: boolean;
  grpcHost: string;
  grpcPort: number;
  grpcTls: boolean;
  registryUrl: string;
  explorer: string;
  dataDir: string;
};

export type ConfigResult =
  { ok: true; config: Config } | { ok: false; errors: string[] };

const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{50}$/;
const KEY = /^[0-9a-fA-F]{64}$/;

/** A user_config value that was left empty, or never substituted by the host. */
function given(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '' || /^\$\{.*\}$/.test(trimmed)) return undefined;
  return trimmed;
}

/** "12.5" -> 12500000n. At most six decimals, and more than zero. */
export function parseCcd(text: string, name: string): bigint {
  if (!/^\d+(\.\d{1,6})?$/.test(text)) {
    throw new Error(
      `${name} must be a CCD amount with at most 6 decimals (got "${text}")`,
    );
  }
  const [whole = '0', fraction = ''] = text.split('.');
  const micro = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
  if (micro <= 0n) throw new Error(`${name} must be greater than zero`);
  return micro;
}

export function formatCcd(micro: bigint): string {
  const whole = micro / 1_000_000n;
  const fraction = String(micro % 1_000_000n)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export const DEFAULT_CAPS = { perCall: '10', daily: '50', total: '200' };

/** Default location of the ledger: a folder of the user's own, not the bundle. */
export function defaultDataDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  if (platform === 'win32') {
    return join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'ccd-pay');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'ccd-pay');
  }
  return join(env.XDG_DATA_HOME ?? join(home, '.local', 'share'), 'ccd-pay');
}

/**
 * Reads and checks the settings. The messages name the setting and what is
 * wrong, and never quote the key.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ConfigResult {
  const errors: string[] = [];

  const account = given(env.CCD_ACCOUNT);
  if (!account) errors.push('Concordium account address is not set');
  else if (!BASE58_ADDRESS.test(account)) {
    errors.push('Concordium account address is not a valid address');
  }

  const key = given(env.CCD_KEY);
  if (!key) errors.push('Private key is not set');
  else if (!KEY.test(key)) {
    errors.push(
      `Private key must be 64 hexadecimal characters (it has ${key.length} characters)`,
    );
  }

  const networkText = (given(env.CCD_NETWORK) ?? 'testnet').toLowerCase();
  if (networkText !== 'testnet' && networkText !== 'mainnet') {
    errors.push('Network must be "testnet" or "mainnet"');
  }

  const caps: Record<'perCall' | 'daily' | 'total', bigint> = {
    perCall: 0n,
    daily: 0n,
    total: 0n,
  };
  const capSettings = [
    ['perCall', 'CCD_CAP_PER_CALL', 'Per-call cap'],
    ['daily', 'CCD_CAP_DAILY', 'Daily cap'],
    ['total', 'CCD_CAP_TOTAL', 'Total cap'],
  ] as const;
  for (const [field, variable, title] of capSettings) {
    try {
      caps[field] = parseCcd(
        given(env[variable]) ?? DEFAULT_CAPS[field],
        title,
      );
    } catch (error) {
      errors.push((error as Error).message);
    }
  }
  if (errors.length === 0) {
    if (caps.perCall > caps.daily) {
      errors.push('Per-call cap cannot be higher than the daily cap');
    }
    if (caps.daily > caps.total) {
      errors.push('Daily cap cannot be higher than the total cap');
    }
  }

  const onlyText = (given(env.CCD_ONLY_VERIFIED) ?? 'true').toLowerCase();
  if (!['true', 'false'].includes(onlyText)) {
    errors.push('"Only pay verified agents" must be true or false');
  }

  const askText = (given(env.CCD_ASK_BEFORE_PAY) ?? 'true').toLowerCase();
  if (!['true', 'false'].includes(askText)) {
    errors.push('"Ask me before every payment" must be true or false');
  }

  const portText = given(env.CCD_GRPC_PORT) ?? '20000';
  const grpcPort = Number(portText);
  if (!Number.isInteger(grpcPort) || grpcPort < 1 || grpcPort > 65535) {
    errors.push('CCD_GRPC_PORT must be a port number');
  }

  const registryUrl = given(env.CCD_REGISTRY_URL) ?? DEFAULT_REGISTRY_URL;
  if (!/^https:\/\//i.test(registryUrl) && !isLocalHttp(registryUrl)) {
    errors.push('CCD_REGISTRY_URL must use HTTPS');
  }

  if (errors.length > 0) return { ok: false, errors };

  const network = networkText as NetworkName;
  return {
    ok: true,
    config: {
      network,
      networkId: NETWORKS[network].id,
      account: account!,
      key: key!,
      perCall: caps.perCall,
      daily: caps.daily,
      total: caps.total,
      onlyVerified: onlyText === 'true',
      askBeforePay: askText === 'true',
      grpcHost: given(env.CCD_GRPC_HOST) ?? NETWORKS[network].grpcHost,
      grpcPort,
      grpcTls: (given(env.CCD_GRPC_TLS) ?? 'true') !== 'false',
      registryUrl,
      explorer: NETWORKS[network].explorer,
      dataDir: given(env.CCD_DATA_DIR) ?? defaultDataDir(),
    },
  };
}

/** Plain HTTP is allowed to the registry only for a test on this machine. */
function isLocalHttp(url: string): boolean {
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url);
}
