import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const AGENT_CARD_FILE = 'agent-card/sitelenz.agent-card.json';

/**
 * Reads the committed Agent Card once, as bytes. The boot stops if the file is
 * missing or unreadable, or if the origin of the card's own `url` is not this
 * deployment's: serving either would break the registration.
 * Relative to `process.cwd()`, like package.json in configuration.ts.
 */
export function loadRegisteredAgentCard(publicBaseUrl: string): Buffer {
  const bytes = readFileSync(join(process.cwd(), AGENT_CARD_FILE));
  // Parsed only to check its URL; the bytes themselves are what is served.
  const { url } = JSON.parse(bytes.toString('utf8')) as { url?: unknown };
  const expected = new URL(publicBaseUrl).origin;
  const actual =
    typeof url === 'string' && URL.canParse(url) ? new URL(url).origin : null;
  if (actual !== expected) {
    throw new Error(
      `${AGENT_CARD_FILE} is for ${actual ?? 'no valid URL'}, but PUBLIC_BASE_URL is ${expected}. ` +
        'Set PUBLIC_BASE_URL to the card origin, or build and register a card for this origin.',
    );
  }
  return bytes;
}
