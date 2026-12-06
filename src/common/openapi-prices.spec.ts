/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- the document is walked as plain JSON */
import { applyConfiguredPrices } from './openapi-prices';

const PRICES = { technology: 0.002, seo: 0.003, full: 0.8, standard: 0.4 };

const doc = () => ({
  info: { description: 'costs $9.99 in this unrelated text' },
  paths: {
    '/v1/analyze': {
      get: {
        responses: {
          '200': {
            content: {
              'application/json': {
                schema: {
                  example: {
                    endpoints: [
                      { path: '/v1/analyze/technology', price: '$0.01' },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    },
    '/v1/analyze/technology': {
      post: {
        description:
          'Requires an x402 payment of $0.01, enforced via the header.',
        responses: {
          '402': { description: 'Payment required - $0.01, raw x402 body' },
        },
      },
    },
    '/v1/analyze/technology/{id}': {
      get: { description: 'Free. Not $0.01.' },
    },
    '/v1/analyze/seo': {
      post: { description: 'Requires an x402 payment of $0.01.' },
    },
    '/v1/analyze/full': {
      post: { description: 'Requires an x402 payment of $0.80.' },
    },
    '/health': { get: { description: 'worth $0.01 of nothing' } },
  },
});

describe('applyConfiguredPrices', () => {
  it("replaces each endpoint's hard-coded price with its configured price", () => {
    const out = applyConfiguredPrices(doc(), PRICES).paths as Record<
      string,
      any
    >;
    expect(out['/v1/analyze/technology'].post.description).toBe(
      'Requires an x402 payment of $0.002, enforced via the header.',
    );
    expect(
      out['/v1/analyze/technology'].post.responses['402'].description,
    ).toBe('Payment required - $0.002, raw x402 body');
    expect(out['/v1/analyze/technology/{id}'].get.description).toBe(
      'Free. Not $0.002.',
    );
    expect(out['/v1/analyze/seo'].post.description).toBe(
      'Requires an x402 payment of $0.003.',
    );
  });

  it('keeps the two-decimal form of whole cents, as written today', () => {
    const out = applyConfiguredPrices(doc(), PRICES).paths as Record<
      string,
      any
    >;
    expect(out['/v1/analyze/full'].post.description).toBe(
      'Requires an x402 payment of $0.80.',
    );
  });

  it('gives the catalog example the price the catalog itself answers with', () => {
    const out = applyConfiguredPrices(doc(), PRICES).paths as Record<
      string,
      any
    >;
    const example =
      out['/v1/analyze'].get.responses['200'].content['application/json'].schema
        .example;
    expect(example.endpoints[0].price).toBe('$0.002');
  });

  it('touches nothing outside the analyze endpoints', () => {
    const before = doc();
    const out = applyConfiguredPrices(doc(), PRICES);
    expect(out.info).toEqual(before.info);
    expect((out.paths as Record<string, any>)['/health']).toEqual(
      before.paths['/health'],
    );
  });

  it('changes only the amounts: with the old prices configured the document is unchanged', () => {
    const old = { technology: 0.01, seo: 0.01, full: 0.8, standard: 0.4 };
    expect(applyConfiguredPrices(doc(), old)).toEqual(doc());
  });

  it('leaves an endpoint without a configured price as it is', () => {
    const out = applyConfiguredPrices(doc(), { technology: 0.002 })
      .paths as Record<string, any>;
    expect(out['/v1/analyze/seo'].post.description).toBe(
      'Requires an x402 payment of $0.01.',
    );
  });
});
