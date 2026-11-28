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
