import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createRemoteServer } from '../src/remote.js';

export default {
  async fetch(request: Request): Promise<Response> {
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin) {
      return new Response('Origin forbidden', { status: 403 });
    }
    if (request.method !== 'POST') {
      return new Response('Use an MCP client to connect to this endpoint.', {
        status: 405, headers: { Allow: 'POST' },
      });
    }

    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      maxRequestBodySize: 512 * 1024,
    });
    const server = createRemoteServer();
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      response.headers.set('cache-control', 'no-store');
      return response;
    } finally {
      await server.close();
    }
  },
};
