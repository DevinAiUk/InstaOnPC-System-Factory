# Integration handoff

The delivered application runs as a single-operator Next.js workspace. Its default generator is deterministic and uses guided intake plus manually approved sources. In hosted environments, configure `DATABASE_URL` to use Neon-backed persistence. Without it, local development and tests use the file adapter. Live integrations are intentionally stubs: ChatGPT connector authorization does not transfer into this app.

## Data repository

`src/lib/factory/repository.ts` selects Neon whenever `DATABASE_URL` is configured and uses optimistic revisions to prevent silent concurrent overwrites. An empty database is initialized with the workspace table and fictional demos. `src/lib/factory/store.ts` remains the local/test adapter and writes `.factory-data/workspace.json`; it is never used for hosted persistence when Neon is configured. No customer data should be committed to Git.

`docs/schema.sql` covers User, Organization, Project, BusinessProfile, SourceAsset, EvidenceItem, FactLock, Opportunity, Offer, Recommendation, SkillFile, WorkflowSpec, ContentAtom, ContentAsset, Approval, Integration, ExportPackage, KPIBaseline, KPIReport and AuditLog. The original Drizzle schema remains as a reference. The PostgreSQL schema has not been migrated or tested against a hosted database. Integrate it behind the repository interface with transactional optimistic revisions and authenticated organization scoping.

## Access

For a standalone hosted operator instance, set `NEXT_PUBLIC_NEON_AUTH_URL` and `NEON_AUTH_SECRET` using a strong secret (at least 32 characters) supplied by your secret manager. The application uses Neon Auth, not HTTP Basic auth. Outside Sites, auth initialization rejects a missing secret. Signed-out workspace pages and APIs redirect to `/login`. Auth endpoints are passed through, except public signup is denied; Tools/MCP endpoints instead require the server-side machine bearer key.

`FACTORY_HOST=sites` deliberately bypasses application session authentication and is permitted only behind a separately verified owner-private platform gate. It must never be set on an exposed standalone deployment. Neither `FACTORY_ACCESS_PASSWORD` nor `FACTORY_LOCAL_ONLY` implements access control. A Neon session alone does not restrict the shared workspace to its designated operator: provider signup, existing accounts, and operator authorization remain launch gates. See [launch verification](LAUNCH-GATE-VERIFICATION.md).

## Public-site scan

The operator explicitly starts a scan. The scanner accepts one public HTTPS domain, resolves public IPv4 addresses and pins the request to a checked address, rejects credentials and custom ports, does not follow redirects, limits content to 500 KB and limits duration to 10 seconds. It only accepts HTML. Captured text enters the source ledger unapproved. It does not execute JavaScript, scrape protected pages, inspect GBP/socials or fabricate performance observations. Paste an approved source when the page is inaccessible. Network-dependent scan success must be verified in the deployment environment.

## Mock adapters & Composio live delivery

`src/lib/integrations/adapters.ts` exposes `mockAdapter` (local preparation only; execution always rejects) and `composioAdapter` for live delivery via the Composio REST API v3 (`src/lib/integrations/composio.ts`) for HubSpot, Google Drive, Google Docs, and Notion. Downloaded Make/n8n/Zapier files remain implementation specifications, not executable native blueprints.

### Enabling Composio

1. Set `COMPOSIO_API_KEY` on the server (never in client-side env vars or source control). Optionally set `COMPOSIO_USER_ID` (defaults to `single-operator`) and per-toolkit `COMPOSIO_AUTH_CONFIG_*` overrides.
2. Open **Workspace settings** (`/settings`) and click **Connect via Composio** for HubSpot, Google Drive, Google Docs, or Notion. OAuth tokens remain managed by Composio.
3. Open a project's **Export center** (`/projects/[id]/export`), select a connected adapter, click **Prepare delivery payload**, review the exact destination, tool slug, JSON payload, and SHA-256 approval hash, then check approval and click **Approve & deliver via Composio**.
4. The server recomputes the SHA-256 hash over the current project and options before executing; any edit invalidates the approval hash and fails closed (`409`). Secret-like values are blocked before outbound delivery.

To implement additional custom live connectors:

1. Resolve the account, scopes and exact destination using server-held managed credentials.
2. Validate the submitted schema and source permissions.
3. Display the actual destination, fields and payload to the operator for review.
4. Persist approval bound to a hash of the payload and destination; invalidate after edits.
5. Claim an idempotency record before the external write.
6. Execute only the approved action; verify the provider response and read back the created object.
7. Record a redacted audit event with provider object ID, status and correlation ID.
8. Retry 429/5xx at most three times with backoff; route auth failures and exhausted retries to a human.

### HubSpot

Map consented intake email to `contact.email`, verified name to `contact.firstname`, and service/owner to verified portal properties. Do not treat a public phone number or social profile as permission to contact. Discover property IDs, enum values and object write permissions before implementation. Never create a contact or company from inferred personal data. During this build the ChatGPT HubSpot connector reported contact/deal read/write access, but company writes required reauthorization and portal onboarding was incomplete. No CRM records were read into this app or modified.

### Drive / Docs / Notion

Retain `/skills`, `/workspace`, `/automation`, `/baseline`, `/documentation`, `/portfolio`, `/exports`. Prepare the folder manifest, confirm the target folder and permissions, then upload/create reviewed files. Google Docs and Notion adapters must convert structured headings and paragraphs rather than claiming Markdown was already delivered. Verify file IDs and links after actual writes. The provided Drive folder returned no files during this build.

### AI generation

The original AI SDK code is retained for reference but is not called by default. A production LLM adapter must receive approved source excerpts as data, use a bounded structured output schema, recompute scores server-side, preserve fact locks, validate the output, and return a draft with evidence and uncertainty. Never enable website URL-only hallucinated research. Model/API credentials stay server-side. Humanization must preserve exact prices, numeric values, names, links, keywords, quotation and certainty; semantic review is required beyond automated text checks.

### LooperAI handoff

The supplied LooperAI source uses separate ingestion, maker/checker humanization, tenant context and publication handlers. This MVP carries over source traceability, separate review state and bounded recovery. It does not invoke LooperAI's immediate ingestion trigger, recursive humanizer, Inngest jobs or outbound publishing. Future connection requires an explicit adapter contract and payload-bound approval.
