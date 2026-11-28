import {
  createStatusToken,
  hashStatusToken,
  statusTokenMatches,
} from './status-token';

describe('status token', () => {
  it('is 256 random bits, URL safe', () => {
    const tokens = new Set(
      Array.from({ length: 1000 }, () => createStatusToken().token),
    );
    expect(tokens.size).toBe(1000);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('is stored only as a hash that does not contain it', () => {
    const { token, hash } = createStatusToken();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashStatusToken(token));
    expect(hash).not.toContain(token);
  });

  it('matches only its own token', () => {
    const { token, hash } = createStatusToken();
    expect(statusTokenMatches(token, hash)).toBe(true);
    expect(statusTokenMatches(createStatusToken().token, hash)).toBe(false);
    expect(statusTokenMatches(hash, hash)).toBe(false);
    expect(statusTokenMatches('', hash)).toBe(false);
    expect(statusTokenMatches(token, null)).toBe(false);
    expect(statusTokenMatches(token, 'not-hex')).toBe(false);
  });
});
