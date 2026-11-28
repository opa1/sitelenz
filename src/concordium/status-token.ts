import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The secret that lets the buyer of an unconfirmed payment learn its job id.
 * A transaction hash is public on chain, so it must not be enough. The token is
 * given out once, in the 202 response; only its hash is stored.
 */
export function createStatusToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashStatusToken(token) };
}

/** SHA-256 is enough here: the token is 256 random bits, not a password. */
export function hashStatusToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function statusTokenMatches(
  token: string,
  storedHash: string | null,
): boolean {
  if (!storedHash) return false;
  const given = Buffer.from(hashStatusToken(token), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return given.length === stored.length && timingSafeEqual(given, stored);
}
