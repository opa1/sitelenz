import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { envValidationSchema } from './env.validation';
import {
  CONCORDIUM_MAINNET_NETWORK_ID,
  CONCORDIUM_TESTNET_NETWORK_ID,
} from './configuration';

// Public testnet addresses (the registry admin and a sample), used only for
// their shape - env validation never contacts a node.
const ACCOUNT_A = '3whdieGHx43KKRwQYbC5pAUdmWZ61B7yreNRU9i36MtdCvajR8';
const ACCOUNT_B = '4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW';
const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);

/** The minimum env the app needed before Concordium existed. */
const baseEnv = (): Record<string, string> => ({
  NETWORK: 'testnet',
  TESTNET_ALGORAND_NODE_URL: 'https://testnet-api.algonode.cloud',
  TESTNET_PAY_TO_ADDRESS: 'X'.repeat(58),
  TESTNET_USDC_ASSET_ID: '10458941',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  CLOUDINARY_CLOUD_NAME: 'c',
  CLOUDINARY_API_KEY: 'k',
  CLOUDINARY_API_SECRET: 's',
  GROQ_API_KEY: 'g',
  WEBHOOK_SECRET: 'w',
  ANALYZE_PRICE_TECHNOLOGY: '0.01',
  ANALYZE_PRICE_SEO: '0.01',
  ANALYZE_PRICE_SECURITY: '0.01',
  ANALYZE_PRICE_BUSINESS: '0.01',
  ANALYZE_PRICE_UX_ACCESSIBILITY: '0.01',
  ANALYZE_PRICE_SCREENSHOTS: '0.01',
  ANALYZE_PRICE_PERFORMANCE: '0.02',
  ANALYZE_PRICE_AI_SUMMARY: '0.05',
  ANALYZE_PRICE_STANDARD: '0.40',
  ANALYZE_PRICE_FULL: '0.80',
});

const concordiumEnv = (): Record<string, string> => ({
  ...baseEnv(),
  CONCORDIUM_ENABLED: 'true',
  CONCORDIUM_NETWORK: CONCORDIUM_TESTNET_NETWORK_ID,
  CONCORDIUM_SITELENZ_ACCOUNT: ACCOUNT_A,
  CONCORDIUM_SITELENZ_KEY: KEY_A,
  CONCORDIUM_SPONSOR_ACCOUNT: ACCOUNT_B,
  CONCORDIUM_SPONSOR_KEY: KEY_B,
  CONCORDIUM_PRICE_UNITS_PER_USD: '1000000',
  CONCORDIUM_MAX_TIMEOUT_SECONDS: '60',
  CONCORDIUM_SPONSOR_MIN_BALANCE_CCD: '50',
});

const validate = (env: Record<string, string>) => {
  const result = envValidationSchema.validate(env, { abortEarly: false });
  return {
    error: result.error,
    value: result.value as Record<string, unknown>,
  };
};

describe('env validation: Concordium', () => {
  it('boots with the flag absent and no Concordium keys', () => {
    const { error, value } = validate(baseEnv());
    expect(error).toBeUndefined();
    expect(value.CONCORDIUM_ENABLED).toBe(false);
  });

  it('boots with the flag false even if some keys are present or blank', () => {
    const { error } = validate({
      ...baseEnv(),
      CONCORDIUM_ENABLED: 'false',
      CONCORDIUM_SITELENZ_ACCOUNT: '',
    });
    expect(error).toBeUndefined();
  });

  it.each([undefined, ''])(
    'defaults the Concordium price floor to 0 (value %p)',
    (floor) => {
      const env = concordiumEnv();
      if (floor !== undefined) env.CONCORDIUM_MIN_PRICE_USD = floor;
      const { error, value } = validate(env);
      expect(error).toBeUndefined();
      expect(value.CONCORDIUM_MIN_PRICE_USD ?? 0).toBe(0);
    },
  );

  it.each([
    ['0.02', true],
    ['-0.01', false],
    ['cheap', false],
  ])('validates a price floor of %s', (floor, valid) => {
    const { error } = validate({
      ...concordiumEnv(),
      CONCORDIUM_MIN_PRICE_USD: floor,
    });
    expect(error === undefined).toBe(valid);
  });

  it('treats a blank CONCORDIUM_ENABLED= line as off', () => {
    const { error } = validate({ ...baseEnv(), CONCORDIUM_ENABLED: '' });
    expect(error).toBeUndefined();
  });

  it('accepts a complete testnet configuration', () => {
    const { error, value } = validate(concordiumEnv());
    expect(error).toBeUndefined();
    expect(value.CONCORDIUM_GRPC_HOST).toBe('grpc.testnet.concordium.com');
    expect(value.CONCORDIUM_GRPC_PORT).toBe(20000);
    expect(value.CONCORDIUM_ASSET).toBe('CCD');
  });

  it.each([
    'CONCORDIUM_NETWORK',
    'CONCORDIUM_SITELENZ_ACCOUNT',
    'CONCORDIUM_SITELENZ_KEY',
    'CONCORDIUM_SPONSOR_ACCOUNT',
    'CONCORDIUM_SPONSOR_KEY',
    'CONCORDIUM_PRICE_UNITS_PER_USD',
    'CONCORDIUM_MAX_TIMEOUT_SECONDS',
    'CONCORDIUM_SPONSOR_MIN_BALANCE_CCD',
  ])('fails clearly when enabled and %s is missing', (key) => {
    const env = concordiumEnv();
    delete env[key];
    const { error } = validate(env);
    expect(error).toBeDefined();
    expect(error!.message).toContain(key);
    expect(error!.message).toContain('required');
  });

  it('fails when the sponsor account equals the SiteLenz account', () => {
    const { error } = validate({
      ...concordiumEnv(),
      CONCORDIUM_SPONSOR_ACCOUNT: ACCOUNT_A,
    });
    expect(error).toBeDefined();
    expect(error!.message).toContain('must differ');
  });

  it('rejects the mainnet network id', () => {
    const { error } = validate({
      ...concordiumEnv(),
      CONCORDIUM_NETWORK: CONCORDIUM_MAINNET_NETWORK_ID,
    });
    expect(error).toBeDefined();
    expect(error!.message).toContain('CONCORDIUM_NETWORK');
  });

  it('rejects any other network id', () => {
    const { error } = validate({
      ...concordiumEnv(),
      CONCORDIUM_NETWORK: 'ccd:00000000000000000000000000000000',
    });
    expect(error).toBeDefined();
  });

  it.each(['5', '0', '-1', '60.5', 'abc'])(
    'rejects CONCORDIUM_MAX_TIMEOUT_SECONDS=%s',
    (value) => {
      const { error } = validate({
        ...concordiumEnv(),
        CONCORDIUM_MAX_TIMEOUT_SECONDS: value,
      });
      expect(error).toBeDefined();
      expect(error!.message).toContain('CONCORDIUM_MAX_TIMEOUT_SECONDS');
    },
  );

  it('accepts CONCORDIUM_MAX_TIMEOUT_SECONDS=6 (smallest integer above 5)', () => {
    const { error } = validate({
      ...concordiumEnv(),
      CONCORDIUM_MAX_TIMEOUT_SECONDS: '6',
    });
    expect(error).toBeUndefined();
  });

  it('rejects malformed keys and addresses without echoing the key', () => {
    const { error } = validate({
      ...concordiumEnv(),
      CONCORDIUM_SITELENZ_KEY: 'not-a-hex-key-1234',
    });
    expect(error).toBeDefined();
    expect(error!.message).toContain('CONCORDIUM_SITELENZ_KEY');
    expect(error!.message).not.toContain('not-a-hex-key-1234');
  });
});

describe('env validation: finalization timeout override (test only)', () => {
  const KEY = 'CONCORDIUM_FINALIZATION_TIMEOUT_MS';

  it('is unset by default', () => {
    const { error, value } = validate(concordiumEnv());
    expect(error).toBeUndefined();
    expect(value[KEY]).toBeUndefined();
  });

  it('is accepted on testnet', () => {
    const { error, value } = validate({ ...concordiumEnv(), [KEY]: '1' });
    expect(error).toBeUndefined();
    expect(value[KEY]).toBe(1);
  });

  it.each([
    ['the mainnet id', CONCORDIUM_MAINNET_NETWORK_ID],
    ['another id', 'ccd:00000000000000000000000000000000'],
  ])('is rejected with %s', (_label, network) => {
    const { error } = validate({
      ...concordiumEnv(),
      CONCORDIUM_NETWORK: network,
      [KEY]: '1',
    });
    expect(error?.message).toContain(`"${KEY}" is not allowed`);
  });

  it('is rejected without a network', () => {
    const { error } = validate({ ...baseEnv(), [KEY]: '1' });
    expect(error?.message).toContain(`"${KEY}" is not allowed`);
  });

  it.each(['0', '-1', '1.5', 'soon'])('rejects the value %s', (value) => {
    expect(validate({ ...concordiumEnv(), [KEY]: value }).error).toBeDefined();
  });

  it.each([
    '.env.example',
    '.env.production.example',
    'deploy/.env.example',
    'staging/env.example',
  ])('is absent from %s', (file) => {
    expect(readFileSync(join(__dirname, '../..', file), 'utf8')).not.toContain(
      KEY,
    );
  });
});

describe('env validation: deployment settings', () => {
  it.each([undefined, ''])('defaults to production (value %p)', (blank) => {
    const env = baseEnv();
    if (blank !== undefined) {
      env.PUBLIC_BASE_URL = blank;
      env.CLOUDINARY_FOLDER = blank;
    }
    const { error, value } = validate(env);
    expect(error).toBeUndefined();
    expect(value.PUBLIC_BASE_URL).toBe('https://api.sitelenz.online');
    expect(value.CLOUDINARY_FOLDER).toBe('sitelenz');
  });

  it.each([
    ['PUBLIC_BASE_URL', 'https://staging.sitelenz.online', true],
    ['PUBLIC_BASE_URL', 'https://staging.sitelenz.online/', false],
    ['PUBLIC_BASE_URL', 'https://staging.sitelenz.online/api', false],
    ['PUBLIC_BASE_URL', 'staging.sitelenz.online', false],
    ['CLOUDINARY_FOLDER', 'sitelenz-staging', true],
    ['CLOUDINARY_FOLDER', 'apps/sitelenz', true],
    ['CLOUDINARY_FOLDER', '/sitelenz', false],
    ['CLOUDINARY_FOLDER', 'sitelenz/', false],
  ])('validates %s=%s', (key, given, valid) => {
    const { error } = validate({ ...baseEnv(), [key]: given });
    expect(error === undefined).toBe(valid);
  });
});

describe('staging/env.example', () => {
  const text = readFileSync(
    join(__dirname, '../../staging/env.example'),
    'utf8',
  );
  const settings = () => {
    const env: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (match) env[match[1]] = match[2];
    }
    // Set by every Node deployment; Nest allows keys the schema does not name.
    delete env.NODE_ENV;
    return env;
  };
  /** The file as the server will have it, with the placeholders replaced. */
  const filled = () => ({
    ...settings(),
    DATABASE_URL: 'postgresql://u:p@postgres:5432/sitelenz_staging_db',
    CONCORDIUM_SITELENZ_ACCOUNT: ACCOUNT_A,
    CONCORDIUM_SITELENZ_KEY: KEY_A,
    CONCORDIUM_SPONSOR_ACCOUNT: ACCOUNT_B,
    CONCORDIUM_SPONSOR_KEY: KEY_B,
  });

  it('is a complete, valid configuration once filled in', () => {
    const { error, value } = validate(filled());
    expect(error).toBeUndefined();
    expect(value.CONCORDIUM_ENABLED).toBe(true);
  });

  it('does not boot with its account and key placeholders', () => {
    expect(validate(settings()).error).toBeDefined();
  });

  it('uses testnet, staging URLs and its own database, prefix and folder', () => {
    expect(settings()).toMatchObject({
      NETWORK: 'testnet',
      PUBLIC_BASE_URL: 'https://staging.sitelenz.online',
      REDIS_KEY_PREFIX: 'sitelenz-staging',
      CLOUDINARY_FOLDER: 'sitelenz-staging',
    });
    expect(settings().DATABASE_URL).toMatch(/\/sitelenz_staging_db$/);
  });

  it('has no empty line, and omits the optional node and registry settings', () => {
    expect(text).not.toMatch(/^[A-Z0-9_]+=[ \t]*\r?$/m);
    expect(
      Object.keys(settings()).filter((key) =>
        /_GRPC_|_REGISTRY_|_FINALIZATION_/.test(key),
      ),
    ).toEqual([]);
  });

  it('sets a whole-number sponsor balance warning', () => {
    expect(settings().CONCORDIUM_SPONSOR_MIN_BALANCE_CCD).toMatch(/^\d+$/);
  });
});
