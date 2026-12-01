import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Canonicalizer } from './canonicalizer';

export const ANCHOR_PREFIX = 'sitelenz:v1:';

/**
 * What is registered on chain: the prefix and the report hash, 76 bytes. No job
 * id, because the job id unlocks the result and the chain is public.
 */
export function anchorPayload(reportHash: string): string {
  return `${ANCHOR_PREFIX}${reportHash}`;
}

/**
 * The public hashing rule: SHA-256, lowercase hex, over the RFC 8785 canonical
 * JSON of exactly the object the result route answers, without its `proof`
 * block.
 */
@Injectable()
export class ReportHashService {
  constructor(private readonly canonicalizer: Canonicalizer) {}

  async hash(report: Record<string, unknown>): Promise<string> {
    const content = { ...report };
    delete content.proof;
    const canonical = await this.canonicalizer.canonicalize(content);
    return createHash('sha256').update(canonical, 'utf8').digest('hex');
  }
}
