import { buildReport, type ReportSource } from './report';

const job = (overrides: Partial<ReportSource> = {}): ReportSource => ({
  result: { technologies: [] },
  paymentNetwork: 'ccd:4221332d34e1694168c2a0c0b3fd0f27',
  payerIdentityProvider: 'Concordium testnet IP',
  ...overrides,
});

describe('buildReport', () => {
  it('says who stands behind a Concordium payer', () => {
    expect(buildReport(job())).toEqual({
      technologies: [],
      payerIdentity: {
        statement:
          'paid by an identity-backed Concordium account, identity provider: Concordium testnet IP',
        identityProvider: 'Concordium testnet IP',
      },
    });
  });

  it('says so when the provider is unknown', () => {
    expect(
      buildReport(job({ payerIdentityProvider: 'unknown' })),
    ).toMatchObject({
      payerIdentity: { identityProvider: 'unknown' },
    });
  });

  it.each([
    ['an Algorand payment', { paymentNetwork: 'algorand:testnet' }],
    ['an older job', { payerIdentityProvider: null, paymentNetwork: null }],
    [
      'a Concordium job paid before the lookup existed',
      { payerIdentityProvider: null },
    ],
  ])('leaves the result of %s untouched', (_label, overrides) => {
    const source = job(overrides);
    expect(buildReport(source)).toBe(source.result);
  });
});
