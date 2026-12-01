import { Injectable } from '@nestjs/common';

/**
 * RFC 8785 (JSON Canonicalization Scheme) through `canonicalize` 5.1.0 [C40].
 *
 * The package is ESM-only, so it is loaded lazily (never with the flag off) and
 * Jest 30 cannot load it: tests replace this class. The real package is checked
 * against fixed vectors in plain Node (report-hash.service.spec.ts).
 */
@Injectable()
export class Canonicalizer {
  async canonicalize(value: unknown): Promise<string> {
    const { default: serialize } = await import('canonicalize');
    const canonical = serialize(value);
    if (typeof canonical !== 'string') {
      throw new Error('The value has no canonical JSON form');
    }
    return canonical;
  }
}
