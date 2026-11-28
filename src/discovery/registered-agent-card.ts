import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '@nestjs/common';

export const AGENT_CARD_FILE = 'agent-card/sitelenz.agent-card.json';

/**
 * Reads the committed Agent Card once, as bytes. A missing or unreadable file
 * stops the boot: serving anything else would break the on-chain hash.
 * Relative to `process.cwd()`, like package.json in configuration.ts.
 */
export function loadRegisteredAgentCard(
  publicBaseUrl: string,
  logger: Pick<Logger, 'warn'>,
): Buffer {
  const bytes = readFileSync(join(process.cwd(), AGENT_CARD_FILE));
  // Parsed only to compare its URL; the bytes themselves are what is served.
  const { url } = JSON.parse(bytes.toString('utf8')) as { url?: string };
  const expected = `${publicBaseUrl}/.well-known/agent-card.json`;
  if (url !== expected) {
    logger.warn(
      `The committed Agent Card is for ${url ?? 'no URL'}, but this deployment serves it at ${expected}`,
    );
  }
  return bytes;
}
