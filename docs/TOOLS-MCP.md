# Tools API and legacy SSE MCP server

Built against `DevinAiUk/InstaOnPC-System-Factory` commit `68431bde9b35c6e7899e716739837ad2a22991ba`.

The actual repository uses Next.js 16.3.4 / React 19 and Sites/Vinext on Cloudflare, rather than the Next.js 14 configuration in the request. Campaign history is D1 (`factory_documents`, kind `assessment`); the project's separate PostgreSQL repository is unchanged. Neon Auth still protects dashboard routes. No Supabase migration is required. No GitHub push, deployment, Notion edit, or Drive upload is performed by this package.

## Install and place files

Copy the package's `src/`, `workers/` and new `tests/` files to their matching locations at the repository root. Replace `src/middleware.ts` with the supplied version: it delegates dashboard traffic to the existing Neon middleware and checks machine traffic separately. No UI, webhook-ingest, existing lookup, campaign route, or storage implementation is edited. The lookup service copies the existing research algorithm so the original route remains byte-for-byte unchanged. Both REST and MCP invoke the same new service functions directly; MCP does not call localhost or forward bearer secrets to OpenAI.

The included patch is the most precise application path on the recorded base:

```bash
git apply --check factory-tools-mcp.patch
git apply factory-tools-mcp.patch
npm ci
```

For manual installation rather than applying the package/lockfile patch:

```bash
npm install @modelcontextprotocol/sdk@1.32.0
npm install --save-dev miniflare@4.20260515.0 esbuild@0.28.2
```

The repository already supplies `zod`, `openai`, TypeScript, `tsx`, and Wrangler. The two development packages run a real local Worker/D1/Durable Object integration test; they are not required to serve production requests. The MCP SDK is deliberately on its v1 package/API, which supports the requested legacy SSE protocol. A client must support legacy HTTP+SSE. Streamable HTTP clients cannot use this endpoint without an SSE compatibility transport.

## Server settings

Set these in the existing app's secret manager; never put real values in source control or client-side environment variables:

- `FACTORY_API_KEY`: a randomly generated key of at least 32 characters, without leading/trailing whitespace. Generate with `openssl rand -hex 32`. Missing, short or invalid values fail closed with 401.
- `OPENAI_API_KEY`: the existing server-side provider key.
- `OPENAI_MODEL`: optional; preserves the existing default `gpt-5.5`. Model availability is account-dependent; live provider verification is still required.
- Keep `NEON_AUTH_SECRET` and `NEXT_PUBLIC_NEON_AUTH_URL` configured for the existing dashboard/middleware.
- Keep the existing `DB` D1 binding for Tools API storage and rate limiting.

All endpoints require `Authorization: Bearer <FACTORY_API_KEY>`, including both SSE GET and message POST. Browser EventSource cannot attach a bearer header by itself; use an MCP client or header-capable fetch implementation. HTTPS is required on a hosted deployment. Existing hosting-level private access may also require the client to pass that access gateway; it is independent of factory bearer authentication.

## Cloudflare SSE deployment

An SSE connection and its subsequent POSTs must reach the same SDK server instance. A global JavaScript Map is unreliable across Cloudflare isolates or multiple Node replicas. This package puts each Cloudflare session in a Durable Object, with an authenticated app gateway forwarding both endpoint requests to it. No database polling or global isolate affinity is assumed.

1. In `workers/mcp/wrangler.jsonc`, replace the two D1 placeholders with the **same existing campaign database** used by the app. Do not create a new history database. The companion Worker's code uses that database for tool operations.
2. Provision the companion Worker's secrets independently:

   ```bash
   npx wrangler secret put FACTORY_API_KEY --config workers/mcp/wrangler.jsonc
   npx wrangler secret put OPENAI_API_KEY --config workers/mcp/wrangler.jsonc
   # Optional, to match the app's override:
   npx wrangler secret put OPENAI_MODEL --config workers/mcp/wrangler.jsonc
   ```

   The app and companion Worker must use the same factory key and intended AI model. The Worker uses `nodejs_compat_populate_process_env` so existing server-side AI/storage functions can read its own secrets.
3. Review and deploy the companion Worker:

   ```bash
   npx wrangler deploy --config workers/mcp/wrangler.jsonc
   ```

   Its default fetch handler returns 404; it exposes no public service. Its `FactoryMcpSession` class is reached through the binding.
4. Add this external Durable Object namespace to the main app's authoritative Cloudflare configuration, alongside its current D1 binding:

   ```json
   {
     "durable_objects": {
       "bindings": [{
         "name": "FACTORY_MCP",
         "class_name": "FactoryMcpSession",
         "script_name": "instaonpc-factory-mcp-sessions"
       }]
     }
   }
   ```

   For a directly managed Vite deployment, add `durable_objects` to `localBindingConfig` in `vite.config.ts` using this structure. For Sites-managed hosting, verify the platform can provision this external binding through its authoritative deployment configuration. Do not rely on editing generated `dist/server/wrangler.json` as a lasting configuration. If that platform cannot provision the binding, host this build on a directly managed Cloudflare deployment. MCP returns a clear 503 until the binding exists; the Tools API remains usable with DB and keys.
5. Deploy the app and test both authenticated endpoints through its private HTTPS origin.

Durable Objects retain live connection state, not reconnectable protocol state. A restart, eviction or deployment can end a session. Reconnect and initialize again. Campaign drafts and scorecards survive in D1. Sessions expire after 30 minutes and emit heartbeat comments every 15 seconds. Disconnects dispose timers and session entries. Eight requests may be in progress per connection; slow-reader queues are bounded. The DO tracks asynchronous request completion through `waitUntil`. Workerd's local supported compatibility date is used (`2026-05-15`), rather than assuming a newer runtime.

An explicit `FACTORY_MCP_SESSION_MODE=single-instance` enables an in-memory connection manager only on a single Node process. Do not use it for Workers, serverless functions, multiple replicas, or deployments with request-level isolation. The repository's existing D1 storage requires a Cloudflare binding; a standalone Node deployment additionally needs a real database adapter for tool operations. This package does not pretend its D1 adapter runs on a plain Node host.

## REST contracts

| Endpoint | Input | Output / effect |
|---|---|---|
| POST `/api/tools/lookup-business` | `name`, `city`, optional latitude/longitude `location` | Existing web research, citations, proposed contacts/ambiguity; no lead write |
| POST `/api/tools/assess-lead` | `lead`, optional `context` | Saved six-point scorecard, advisory total, ID, missing facts |
| POST `/api/tools/generate-campaign` | `assessmentId` | Loads authoritative assessed lead; generates and saves strategy, email and voice draft; replay returns saved campaign |
| GET `/api/tools/list-campaigns` | `limit` (1–100), `offset` (0–100000) | Shared D1 history and nullable `nextOffset` |

All input objects use strict Zod schemas. `lead` uses the existing businessName/phone/address/city/website/rating/reviews/socials/service/agentName/introduction/tone fields and defaults. A business name is mandatory. Do not invent values for missing fields. JSON bodies are bounded to 64 KiB and require `Content-Type: application/json`. Malformed arguments return 400, wrong content type 415, oversized payload 413, missing assessment 404, concurrent generation 409. Provider/storage errors are redacted 503 responses. History contains generated campaigns from both UI and machine calls, not standalone scorecards or webhook logs. Offset pagination is not a snapshot; new inserts can shift pages.

### Six-point rubric

The repository had no existing six-dimension lead scorecard. This implementation explicitly adds `six-point-v1`: urgency, value, feasibility, evidence, readiness and InstaOnPC service fit. Each is 0–5 with a rationale; 0 means unknown, 1 weak, 2 limited, 3 moderate, 4 strong, 5 compelling and documented. The equal-weight total is calculated on the server as `round(sum / 30 * 100)`, rather than trusting an AI-supplied aggregate. This advisory rubric does not replace the separate project's opportunity-scoring UI. All scorecards require human review.

`assess-lead` always creates a new assessment. Retrying `generate-campaign` with the same saved assessment ID replays its successful campaign. A durable lock serializes overlapping requests; the history and replay record are committed in one D1 batch. A process failure after provider generation but before persistence can still cause a later retry to incur another provider charge. This is retry-safe persistence, not a guarantee of exactly-once provider billing. To intentionally create a new draft, obtain a new assessment ID.

The new code preserves the existing `store:false` Responses API usage. D1 deliberately stores the lead and campaign as requested; `store:false` does not mean the app keeps no history. Secret-like input is rejected and provider exceptions are not returned to agents. Existing D1 hourly limits bound lookup/generation, and lead scoring adds a 30/hour bucket; these inherited quotas currently surface as service-unavailable errors when exceeded.

### Example request sequence

Export the key locally without printing it or saving it to a tracked file, then run:

```bash
curl "$FACTORY_ORIGIN/api/tools/lookup-business" \
  -H "Authorization: Bearer $FACTORY_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"name":"Example Business","city":"Saint Petersburg, FL"}'

curl "$FACTORY_ORIGIN/api/tools/assess-lead" \
  -H "Authorization: Bearer $FACTORY_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"lead":{"businessName":"Example Business","city":"Saint Petersburg, FL"},"context":"Operator supplied facts. Budget and urgency are unknown."}'

# Replace the ID below with the ID returned above.
curl "$FACTORY_ORIGIN/api/tools/generate-campaign" \
  -H "Authorization: Bearer $FACTORY_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"assessmentId":"REPLACE_WITH_RETURNED_UUID"}'

curl "$FACTORY_ORIGIN/api/tools/list-campaigns?limit=25&offset=0" \
  -H "Authorization: Bearer $FACTORY_API_KEY"
```

## MCP client example

The official SDK drives initialization, discovery and JSON-RPC handling. `src/lib/mcp/transport.ts` implements the SDK's `Transport` contract with Fetch streams because its stock `SSEServerTransport` expects Node `IncomingMessage`/`ServerResponse`, which App Router and Workers do not provide.

```ts
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {SSEClientTransport} from '@modelcontextprotocol/sdk/client/sse.js';

const origin = process.env.FACTORY_ORIGIN;
const key = process.env.FACTORY_API_KEY;
if (!origin || !key) throw new Error('Configure FACTORY_ORIGIN and FACTORY_API_KEY');

const client = new Client({name:'instaonpc-coo-agent',version:'1.0.0'});
const transport = new SSEClientTransport(new URL('/api/mcp', origin), {
  requestInit: {headers: {Authorization: `Bearer ${key}`}},
});
try {
  await client.connect(transport);
  const tools = await client.listTools();
  const history = await client.callTool({
    name: 'get_campaign_history', arguments: {limit: 10, offset: 0},
  });
  // Inspect isError and parse JSON from text content; never assume a tool succeeded.
} finally {
  await client.close();
}
```

The SSE stream first announces `event: endpoint` containing `/api/mcp/message?sessionId=<uuid>`. Clients post authenticated JSON-RPC there and receive `event: message` responses on the original stream. Unknown sessions return 404 and require a fresh connection. Session IDs are not credentials. The key is never added to endpoint URLs. Cross-origin browser requests are rejected; agents without an Origin header use bearer authentication normally.

The four tools have detailed Zod input schemas, descriptions, usage sequence, side-effect annotations and explicit human-review instructions. Operational failures return an MCP `isError:true` result, so agents can distinguish errors from successful JSON output. These tools generate drafts and save them; they cannot send outreach or activate external systems.

## Verification and remaining launch steps

Run:

```bash
npm test
npm run lint
npm run build
npx wrangler deploy --config workers/mcp/wrangler.jsonc --dry-run
```

See `TOOLS-MCP-VERIFICATION.md` for the recorded results and inherited type errors. Deploying requires the reviewed binding configuration and secrets above, followed by one real research/score/generation sequence with an approved test lead. Verify the returned sources, six score rationales, draft assets, saved history and retry replay. Confirm unauthenticated GET and POST requests return 401 through the hosted private origin, and that the dashboard and webhook ingress retain their previous behavior.
