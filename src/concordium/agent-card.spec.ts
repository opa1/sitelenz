import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANALYZE_ENDPOINT_CATALOG } from '../analyze/analyze-endpoint-catalog';

const read = (file: string) =>
  readFileSync(join(__dirname, '../../agent-card', file));

describe('committed agent card', () => {
  const bytes = read('sitelenz.agent-card.json');
  const card = JSON.parse(bytes.toString('utf8')) as {
    url: string;
    skills: { id: string }[];
  };

  // Catches any edit, reformat or line-ending conversion of the card.
  it('has the SHA-256 recorded in its README', () => {
    const hash = createHash('sha256').update(bytes).digest('hex');
    expect(read('README.md').toString('utf8')).toContain(`\`${hash}\``);
  });

  it('points at the staging URL', () => {
    expect(card.url).toBe(
      'https://staging.sitelenz.online/.well-known/agent-card.json',
    );
    expect(bytes.toString('utf8')).not.toContain('testnet.sitelenz');
  });

  it('lists one skill per catalog endpoint', () => {
    expect(card.skills.map((s) => s.id).sort()).toEqual(
      ANALYZE_ENDPOINT_CATALOG.map((e) => e.name).sort(),
    );
  });
});

describe('committed agent card, version 2', () => {
  const bytes = read('sitelenz.agent-card.v2.json');
  const parse = (b: Buffer) =>
    JSON.parse(b.toString('utf8')) as {
      url: string;
      skills: unknown[];
      registrations?: { agentId: number }[];
      capabilities: { extensions: { params: { tokenAddress: string } }[] };
    };
  const card = parse(bytes);
  const registration = JSON.parse(
    read('registration.json').toString('utf8'),
  ) as { tokenId: number; tokenAddress: string };

  it('has the SHA-256 recorded in its README', () => {
    const hash = createHash('sha256').update(bytes).digest('hex');
    expect(read('README.md').toString('utf8')).toContain(`\`${hash}\``);
  });

  it('points at its own URL', () => {
    expect(card.url).toBe(
      'https://staging.sitelenz.online/.well-known/agent-card.v2.json',
    );
  });

  it('names the registered token', () => {
    expect(card.capabilities.extensions[0].params.tokenAddress).toBe(
      `ccd:4221332d34e1694168c2a0c0b3fd0f27/cis-2:${registration.tokenAddress}`,
    );
    expect(card.registrations?.map((r) => r.agentId)).toEqual([
      registration.tokenId,
    ]);
  });

  it('lists the same skills as version 1', () => {
    expect(card.skills).toEqual(parse(read('sitelenz.agent-card.json')).skills);
  });
});
