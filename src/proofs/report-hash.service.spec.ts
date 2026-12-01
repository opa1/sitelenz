import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Canonicalizer } from './canonicalizer';
import { anchorPayload, ReportHashService } from './report-hash.service';

/**
 * Jest cannot load the ESM-only `canonicalize`, so the service gets a stand-in
 * that runs the REAL package in plain Node. The vectors are fixed: the first
 * two are the RFC 8785 examples, the third a stored report.
 */
class PlainNodeCanonicalizer extends Canonicalizer {
  override canonicalize(value: unknown): Promise<string> {
    const code =
      "import('canonicalize').then(({default:c})=>{let s='';process.stdin.setEncoding('utf8').on('data',d=>s+=d).on('end',()=>process.stdout.write(Buffer.from(c(JSON.parse(s)),'utf8').toString('base64')))})";
    const run = spawnSync(process.execPath, ['-e', code], {
      cwd: join(__dirname, '../..'),
      input: JSON.stringify(value),
      encoding: 'utf8',
    });
    if (run.status !== 0) throw new Error(run.stderr);
    return Promise.resolve(Buffer.from(run.stdout, 'base64').toString('utf8'));
  }
}

/** A '^' in an input stands for one backslash. */
const json = (text: string) =>
  JSON.parse(text.replaceAll('^', String.fromCharCode(92))) as Record<
    string,
    unknown
  >;

const VECTORS = [
  {
    name: 'RFC 8785 numbers, strings and literals',
    input: `{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"^u20ac$^u000F^u000aA'^u0042^u0022^u005c^^^"^/","literals":[null,true,false]}`,
    canonical:
      'eyJsaXRlcmFscyI6W251bGwsdHJ1ZSxmYWxzZV0sIm51bWJlcnMiOlszMzMzMzMzMzMuMzMzMzMzMywxZSszMCw0LjUsMC4wMDIsMWUtMjddLCJzdHJpbmciOiLigqwkXHUwMDBmXG5BJ0JcIlxcXFxcIi8ifQ==',
    sha256: '2d5e01a318d0f0879ab568c4be289c8b1f64ef8921a53c6277d5e069978baacb',
  },
  {
    name: 'RFC 8785 key ordering by UTF-16 code units',
    input: `{"^u20ac":"Euro Sign","^r":"Carriage Return","^ufb33":"Hebrew Letter Dalet With Dagesh","1":"One","^ud83d^ude00":"Emoji: Grinning Face","^u0080":"Control","^u00f6":"Latin Small Letter O With Diaeresis"}`,
    canonical:
      'eyJcciI6IkNhcnJpYWdlIFJldHVybiIsIjEiOiJPbmUiLCLCgCI6IkNvbnRyb2wiLCLDtiI6IkxhdGluIFNtYWxsIExldHRlciBPIFdpdGggRGlhZXJlc2lzIiwi4oKsIjoiRXVybyBTaWduIiwi8J+YgCI6IkVtb2ppOiBHcmlubmluZyBGYWNlIiwi76yzIjoiSGVicmV3IExldHRlciBEYWxldCBXaXRoIERhZ2VzaCJ9',
    sha256: '5e321556d22018a9656991a9e94f77ec175fa193e52a2429d312f8419ec8b08c',
  },
  {
    name: 'a technology report',
    input:
      '{"technologies":[{"name":"Cloudflare","category":"infrastructure","confidence":0.8999999999999999}]}',
    canonical:
      'eyJ0ZWNobm9sb2dpZXMiOlt7ImNhdGVnb3J5IjoiaW5mcmFzdHJ1Y3R1cmUiLCJjb25maWRlbmNlIjowLjg5OTk5OTk5OTk5OTk5OTksIm5hbWUiOiJDbG91ZGZsYXJlIn1dfQ==',
    sha256: 'afd9ebf363be68371933947f5ae033944f71af88be763dd9afa6297b205dccfd',
  },
];

describe('ReportHashService, fixed RFC 8785 vectors', () => {
  const canonicalizer = new PlainNodeCanonicalizer();
  const service = new ReportHashService(canonicalizer);

  it.each(VECTORS)('$name', async ({ input, canonical, sha256 }) => {
    await expect(canonicalizer.canonicalize(json(input))).resolves.toBe(
      Buffer.from(canonical, 'base64').toString('utf8'),
    );
    await expect(service.hash(json(input))).resolves.toBe(sha256);
  });

  it('ignores the proof block and the order of keys', async () => {
    const [, , report] = VECTORS;
    const parsed = json(report.input);
    await expect(
      service.hash({
        proof: { anchorTxHash: 'x', anchorStatus: 'anchored' },
        ...parsed,
      }),
    ).resolves.toBe(report.sha256);
  });

  it('changes with any change to the content', async () => {
    const [, , report] = VECTORS;
    await expect(
      service.hash(json(report.input.replace('Cloudflare', 'cloudflare'))),
    ).resolves.not.toBe(report.sha256);
  });
});

describe('anchorPayload', () => {
  it('is the prefix and the hash: 76 bytes, no job id', () => {
    const payload = anchorPayload('a'.repeat(64));
    expect(payload).toBe(`sitelenz:v1:${'a'.repeat(64)}`);
    expect(Buffer.byteLength(payload)).toBe(76);
    expect(Buffer.byteLength(payload)).toBeLessThan(256);
  });
});
