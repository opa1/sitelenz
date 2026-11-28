import type { OpenAPIObject } from '@nestjs/swagger';

/** Only the create routes: `/v1/analyze/{name}`. */
const PAID_PATH = /^\/v1\/analyze\/[a-z-]+$/;

const PENDING_RESPONSE = {
  description:
    'Concordium payments only: the payment was submitted but is not confirmed yet. Do NOT pay again. `statusToken` and `jobStatusUrl` are returned only to the request that submitted the payment; keep the token, it is shown once.',
  content: {
    'application/json': {
      schema: {
        type: 'object' as const,
        required: ['status', 'txHash', 'statusUrl', 'message'],
        properties: {
          status: {
            type: 'string' as const,
            enum: ['pending', 'completed', 'failed'],
          },
          txHash: { type: 'string' as const },
          statusUrl: {
            type: 'string' as const,
            description: 'Public route; answers with the status only',
          },
          statusToken: {
            type: 'string' as const,
            description: 'Secret; send it as X-Status-Token to jobStatusUrl',
          },
          jobStatusUrl: {
            type: 'string' as const,
            description: 'Answers with the job id, given the token',
          },
          message: { type: 'string' as const },
        },
      },
    },
  },
};

/**
 * Adds the 202 answer to every paid route. Applied only when Concordium is
 * enabled, so with the flag off the OpenAPI document is unchanged.
 */
export function documentConcordiumPendingResponse(
  document: OpenAPIObject,
): OpenAPIObject {
  for (const [path, item] of Object.entries(document.paths)) {
    if (item.post && PAID_PATH.test(path)) {
      item.post.responses['202'] = PENDING_RESPONSE;
    }
  }
  return document;
}
