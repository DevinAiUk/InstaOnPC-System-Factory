import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { readFile } from 'node:fs/promises';

// Ensure the secret is set before importing middleware
process.env.NEON_AUTH_SECRET = 'test-secret-that-is-at-least-32-chars-long-here';

import middleware from '../src/middleware';

test('middleware is exported and configured for Neon Auth', async () => {
  assert.equal(typeof middleware, 'function', 'Middleware should be exported as default function');
  
  const req = new NextRequest('http://localhost/projects');
  const res = await middleware(req, {} as any);
  
  assert.equal(res.status, 307, 'Signed-out page access must redirect to login');
  assert.equal(new URL(res.headers.get('location')!).pathname, '/login');
  const api = await middleware(new NextRequest('http://localhost/api/projects'), {} as any);
  assert.equal(api.status, 307, 'Signed-out API access must not expose workspace data');
  assert.equal(new URL(api.headers.get('location')!).pathname, '/login');
});

test('public email signup is blocked through the auth proxy', async () => {
  const response = await middleware(new NextRequest('http://localhost/api/auth/sign-up/email', { method: 'POST' }), {} as any);
  assert.equal(response.status, 403);
});

test('the login page does not offer a shared demo account', async () => {
  const source = await readFile(new URL('../src/app/login/page.tsx', import.meta.url), 'utf8');
  assert.equal(/handleDemoSignup|signUp\.email|Demo Login/.test(source), false, 'shared demo signup must not be included');
});
