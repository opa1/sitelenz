import type { OpenAPIObject } from '@nestjs/swagger';
import { documentConcordiumPendingResponse } from './concordium-openapi';

const operation = () => ({ responses: { '200': { description: 'ok' } } });

describe('documentConcordiumPendingResponse', () => {
  it('adds the 202 to the paid POST routes only', () => {
    const document = {
      paths: {
        '/v1/analyze/technology': { post: operation(), get: operation() },
        '/v1/analyze/ux-accessibility': { post: operation() },
        '/v1/analyze/technology/{id}/retry': { post: operation() },
        '/v1/analyze': { get: operation() },
        '/v1/other': { post: operation() },
      },
    } as unknown as OpenAPIObject;

    documentConcordiumPendingResponse(document);

    const with202 = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([, op]) => '202' in (op as { responses: object }).responses)
        .map(([method]) => `${method} ${path}`),
    );
    expect(with202).toEqual([
      'post /v1/analyze/technology',
      'post /v1/analyze/ux-accessibility',
    ]);
    expect(
      JSON.stringify(document.paths['/v1/analyze/technology'].post),
    ).toContain('statusToken');
  });
});
