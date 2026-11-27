import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';

// Exercise the actual SDK handler with the parameter name that the route
// directory supplies, using a loopback provider rather than live credentials.
test('auth catch-all forwards the sign-in path to the provider', async () => {
  let receivedPath = '';
  const server = createServer((request, response) => {
    receivedPath = request.url || '';
    response.writeHead(401, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ message: 'Invalid credentials' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    process.env.NEON_AUTH_SECRET = 'test-secret-at-least-32-chars-long-here';
    process.env.NEXT_PUBLIC_NEON_AUTH_URL = `http://127.0.0.1:${address.port}`;
    const root = new URL('../src/app/api/auth/', import.meta.url);
    const directories = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory() && /^\[\.\.\..+\]$/.test(entry.name));
    assert.equal(directories.length, 1);
    const name = directories[0].name.slice(4, -1);
    const route = await import(new URL(`${directories[0].name}/route.ts`, root).href);
    const request = new Request('http://localhost/api/auth/sign-in/email', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nobody@example.test', password: 'fixture-only' }),
    });
    const result = await route.POST(request, { params: Promise.resolve({ [name]: ['sign-in', 'email'] }) });
    assert.equal(result.status, 401);
    assert.equal(receivedPath, '/sign-in/email');
  } finally {
    server.close();
    await once(server, 'close');
  }
});
