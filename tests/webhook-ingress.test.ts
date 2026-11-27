import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { emptyLead } from '../src/lib/campaign/model';

// Synthetic signing material only; never read local credentials or Wrangler config.
const secret = 'local-webhook-regression-fixture-only';
const root = fileURLToPath(new URL('..', import.meta.url));
const endpoint = 'http://localhost/api/webhook-ingest';
const timestamp = () => String(Math.floor(Date.now() / 1000));
const event = () => ({
  schemaVersion: '1.0',
  event: 'lead.created',
  eventId: randomUUID(),
  lead: { ...emptyLead, businessName: 'Fictional local webhook lead' },
});

// Sign independently of the production verifier, including the exact raw body.
function signed(raw: string, time = timestamp()) {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-factory-timestamp': time,
      'x-factory-signature': createHmac('sha256', secret)
        .update(`${time}.${raw}`)
        .digest('hex'),
    },
    body: raw,
  };
}

function localWorker(bundle: string, configured = true) {
  return new Miniflare({
    modules: true,
    modulesRoot: dirname(bundle),
    scriptPath: bundle,
    compatibilityDate: '2026-05-15',
    compatibilityFlags: ['nodejs_compat', 'nodejs_compat_populate_process_env'],
    host: '127.0.0.1',
    port: 0,
    bindings: configured ? { FACTORY_WEBHOOK_SECRET: secret } : {},
    d1Databases: { DB: 'webhook-ingress-local-test' },
    d1Persist: false,
    // Fail closed if the route ever starts making outbound requests.
    outboundService: () => new Response('External services disabled in tests', { status: 502 }),
  });
}

test('signed webhook ingress dispatches the real route with local D1', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'factory-webhook-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bundle = join(directory, 'worker.mjs');
  await build({
    absWorkingDir: root,
    entryPoints: ['tests/fixtures/webhook-ingress-worker.ts'],
    outfile: bundle,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['cloudflare:workers', 'node:*'],
    // Use Next's actual NextResponse implementation without the Node-only
    // next/server barrel (its unrelated user-agent parser needs __dirname).
    alias: { 'next/server': 'next/dist/server/web/spec-extension/response.js' },
    logLevel: 'silent',
  });
  const worker = localWorker(bundle);
  t.after(() => worker.dispose());
  await worker.ready;
  const db = await worker.getD1Database('DB');

  async function documents() {
    const exists = await db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='factory_documents'",
    ).first();
    if (!exists) return [];
    const result = await db.prepare(
      'SELECT id, kind, payload, revision, updated_at FROM factory_documents ORDER BY id',
    ).all<{ id: string; kind: string; payload: string; revision: number; updated_at: string }>();
    return result.results;
  }

  t.beforeEach(async () => {
    if ((await documents()).length) {
      await db.prepare('DELETE FROM factory_documents').run();
    }
  });

  await t.test('valid HMAC returns 202 and persists the parsed lead in D1', async () => {
    const payload = event();
    const response = await worker.dispatchFetch(endpoint, signed(JSON.stringify(payload)));
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), {
      accepted: true, duplicate: false, eventId: payload.eventId,
    });
    const rows = await documents();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, payload.eventId);
    assert.equal(rows[0].kind, 'inbound');
    assert.equal(rows[0].revision, 1);
    const saved = JSON.parse(rows[0].payload);
    assert.equal(typeof saved.receivedAt, 'string');
    assert.ok(Number.isFinite(Date.parse(saved.receivedAt)));
    const { receivedAt, ...savedEvent } = saved;
    assert.deepEqual(savedEvent, payload);
  });

  await t.test('replayed event returns 200 duplicate with exactly one unchanged persisted lead', async () => {
    const payload = event();
    const raw = JSON.stringify(payload);
    const first = await worker.dispatchFetch(endpoint, signed(raw));
    assert.equal(first.status, 202);
    assert.deepEqual(await first.json(), {
      accepted: true, duplicate: false, eventId: payload.eventId,
    });
    const original = await documents();
    assert.equal(original.length, 1);
    assert.equal(original[0].id, payload.eventId);

    const replay = await worker.dispatchFetch(endpoint, signed(raw));
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), {
      accepted: true, duplicate: true, eventId: payload.eventId,
    });
    assert.deepEqual(await documents(), original);

    // Idempotency is keyed by eventId, not by raw-body equality; a signed
    // retry with changed lead data must not overwrite the original record.
    const changed = { ...payload, lead: { ...payload.lead, city: 'Changed on retry' } };
    const retry = await worker.dispatchFetch(endpoint, signed(JSON.stringify(changed)));
    assert.equal(retry.status, 200);
    assert.deepEqual(await retry.json(), {
      accepted: true, duplicate: true, eventId: payload.eventId,
    });
    assert.deepEqual(await documents(), original);
  });

  await t.test('correct HMAC with a stale timestamp returns 401 without persisting', async () => {
    const time = String(Math.floor(Date.now() / 1000) - 600);
    const response = await worker.dispatchFetch(endpoint, signed(JSON.stringify(event()), time));
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Invalid or expired signature' });
    assert.deepEqual(await documents(), []);
  });

  await t.test('a body tampered after signing returns 401 without persisting', async () => {
    const payload = event();
    const request = signed(JSON.stringify(payload));
    request.body = JSON.stringify({
      ...payload, lead: { ...payload.lead, businessName: 'Tampered but schema-valid lead' },
    });
    const response = await worker.dispatchFetch(endpoint, request);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Invalid or expired signature' });
    assert.deepEqual(await documents(), []);
  });

  await t.test('malformed signature with a current timestamp returns 401', async () => {
    const request = signed(JSON.stringify(event()));
    request.headers['x-factory-signature'] = 'invalid-signature';
    const response = await worker.dispatchFetch(endpoint, request);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Invalid or expired signature' });
    assert.deepEqual(await documents(), []);
  });

  await t.test('a signed body of exactly 50000 characters remains accepted', async () => {
    // JSON whitespace padding keeps the lead schema valid at the raw-body limit.
    const payload = event();
    const raw = JSON.stringify(payload).padEnd(50000, ' ');
    assert.equal(raw.length, 50000);
    const response = await worker.dispatchFetch(endpoint, signed(raw));
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), {
      accepted: true, duplicate: false, eventId: payload.eventId,
    });
    assert.equal((await documents()).length, 1);
  });

  await t.test('a signed body above 50000 characters returns 413 without persisting', async () => {
    const raw = JSON.stringify(event()).padEnd(50001, ' ');
    assert.equal(raw.length, 50001);
    const response = await worker.dispatchFetch(endpoint, signed(raw));
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: 'Payload too large' });
    assert.deepEqual(await documents(), []);
  });

  await t.test('a correctly signed credential-shaped lead returns 400 without persisting', async () => {
    const payload = event();
    // Deliberately fake credential-shaped text, not a usable credential.
    payload.lead.reviews = 'password=syntheticFixtureOnly123';
    const response = await worker.dispatchFetch(endpoint, signed(JSON.stringify(payload)));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Credentials are not allowed in lead data.' });
    assert.deepEqual(await documents(), []);
  });

  await t.test('an absent webhook secret returns 503 without writing to D1', async (t) => {
    // A separate isolate has no secret binding; never mutate the host environment.
    const unconfigured = localWorker(bundle, false);
    t.after(() => unconfigured.dispose());
    await unconfigured.ready;
    const response = await unconfigured.dispatchFetch(endpoint, signed(JSON.stringify(event())));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'Inbound webhook is not configured.' });
    const isolatedDb = await unconfigured.getD1Database('DB');
    const table = await isolatedDb.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='factory_documents'",
    ).first();
    assert.equal(table, null, 'unconfigured ingress must not initialize persistent storage');
  });
});
