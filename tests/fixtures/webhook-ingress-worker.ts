// Local-only route adapter. Never deploy this fixture.
// Keep signature validation, schema validation and persistence in the real route.
import { POST } from '../../src/app/api/webhook-ingest/route';

export default {
  async fetch(request: Request) {
    if (new URL(request.url).pathname !== '/api/webhook-ingest') {
      return new Response('Not found', { status: 404 });
    }
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405 });
    }
    return POST(request);
  },
};
