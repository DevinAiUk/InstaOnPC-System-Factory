import test from "node:test";
import assert from "node:assert/strict";
import {
  composioConfigured,
  createConnectLink,
  disconnectAccount,
  executeComposioTool,
  getAdapterConnectionStatuses,
  type FetchLike,
} from "../src/lib/integrations/composio";
import {
  composioAdapter,
  computeApprovalHash,
} from "../src/lib/integrations/adapters";
import { SEED_PROJECTS } from "../src/lib/mock-data/seed";
import { hydrate } from "../src/lib/factory/store";

const sampleProject = hydrate(SEED_PROJECTS[0], true);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("composioConfigured fails closed when COMPOSIO_API_KEY is absent", async () => {
  assert.equal(composioConfigured({}), false);
  assert.equal(composioConfigured({ COMPOSIO_API_KEY: "   " }), false);
  assert.equal(composioConfigured({ COMPOSIO_API_KEY: "ak_test_123" }), true);

  const status = await getAdapterConnectionStatuses({ env: {} });
  assert.equal(status.configured, false);
  assert.equal(status.adapters.length, 4);
  assert.ok(status.adapters.every((a) => !a.connected && a.status === "UNCONFIGURED"));
});

test("getAdapterConnectionStatuses queries Composio v3 and maps active accounts", async () => {
  const calls: Array<{ url: string; apiKey: string | null }> = [];
  const mockFetch: FetchLike = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, apiKey: headers.get("x-api-key") });
    return jsonResponse({
      items: [
        { id: "ca_hubspot_1", toolkit: { slug: "hubspot" }, status: "ACTIVE" },
        { id: "ca_docs_1", toolkit: { slug: "googledocs" }, status: "INITIALIZING" },
      ],
    });
  };

  const status = await getAdapterConnectionStatuses({
    env: { COMPOSIO_API_KEY: "ak_test_key", COMPOSIO_USER_ID: "op-1" },
    fetchImpl: mockFetch,
  });

  assert.equal(status.configured, true);
  assert.equal(status.userId, "op-1");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes("/api/v3/connected_accounts?"));
  assert.ok(calls[0].url.includes("user_ids=op-1"));
  assert.equal(calls[0].apiKey, "ak_test_key");

  const hubspot = status.adapters.find((a) => a.adapter === "hubspot");
  const docs = status.adapters.find((a) => a.adapter === "google-docs");
  const notion = status.adapters.find((a) => a.adapter === "notion");
  assert.equal(hubspot?.connected, true);
  assert.equal(hubspot?.connectedAccountId, "ca_hubspot_1");
  assert.equal(docs?.connected, false);
  assert.equal(docs?.status, "INITIALIZING");
  assert.equal(notion?.status, "NOT_CONNECTED");
});

test("createConnectLink resolves auth config and posts to connected_accounts/link", async () => {
  const requests: Array<{ method: string; url: string; body?: unknown }> = [];
  const mockFetch: FetchLike = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const parsedBody =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    requests.push({ method, url, body: parsedBody });

    if (url.includes("/auth_configs")) {
      return jsonResponse({
        items: [{ id: "ac_notion_1", status: "ENABLED" }],
      });
    }
    if (url.endsWith("/connected_accounts/link")) {
      return jsonResponse(
        {
          redirect_url: "https://connect.composio.dev/link/ln_123",
          connected_account_id: "ca_notion_new",
          expires_at: "2026-12-04T02:00:00Z",
        },
        201,
      );
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const link = await createConnectLink("notion", {
    callbackUrl: "https://app.example.com/settings?composio=notion",
    env: { COMPOSIO_API_KEY: "ak_test_key" },
    fetchImpl: mockFetch,
  });

  assert.equal(link.redirectUrl, "https://connect.composio.dev/link/ln_123");
  assert.equal(link.connectedAccountId, "ca_notion_new");
  assert.equal(requests.length, 2);
  assert.equal(requests[1].method, "POST");
  assert.deepEqual(requests[1].body, {
    auth_config_id: "ac_notion_1",
    user_id: "single-operator",
    callback_url: "https://app.example.com/settings?composio=notion",
  });
});

test("disconnectAccount sends DELETE to connected_accounts/{id}", async () => {
  let deletedUrl = "";
  const mockFetch: FetchLike = async (input, init) => {
    assert.equal(init?.method, "DELETE");
    deletedUrl = String(input);
    return new Response(null, { status: 204 });
  };

  const res = await disconnectAccount("ca_hubspot_1", {
    env: { COMPOSIO_API_KEY: "ak_test_key" },
    fetchImpl: mockFetch,
  });
  assert.equal(res.disconnected, true);
  assert.ok(deletedUrl.endsWith("/connected_accounts/ca_hubspot_1"));
});

test("executeComposioTool retries transient 5xx and succeeds", async () => {
  let attempts = 0;
  const mockFetch: FetchLike = async () => {
    attempts++;
    if (attempts === 1) {
      return new Response("upstream error", { status: 502 });
    }
    return jsonResponse({
      successful: true,
      data: { id: "doc_123" },
      log_id: "log_abc",
    });
  };

  const result = await executeComposioTool(
    "GOOGLEDOCS_CREATE_DOCUMENT_MARKDOWN",
    { title: "Test", markdown_text: "# Hello" },
    {
      connectedAccountId: "ca_docs_1",
      env: { COMPOSIO_API_KEY: "ak_test_key" },
      fetchImpl: mockFetch,
    },
  );
  assert.equal(attempts, 2);
  assert.equal(result.successful, true);
  assert.equal(result.logId, "log_abc");
});

test("composioAdapter binds execution to payload approvalHash and blocks tampering", async () => {
  const adapter = composioAdapter("hubspot");
  const plan = await adapter.prepare(sampleProject, {
    contactEmail: "owner@example.com",
    contactFirstName: "Taylor",
    connectedAccountId: "ca_hubspot_1",
  });

  assert.equal(plan.mode, "composio");
  assert.equal(plan.toolSlug, "HUBSPOT_CREATE_CONTACT");
  assert.equal(plan.approvalHash.length, 64);

  // Unapproved call must fail before any fetch
  await assert.rejects(
    () =>
      adapter.execute(
        plan,
        { approved: false, approvalHash: plan.approvalHash },
        {
          env: { COMPOSIO_API_KEY: "ak_test_key" },
          fetchImpl: async () => {
            throw new Error("fetch should not be called");
          },
        },
      ),
    /Explicit operator approval/,
  );

  // Tampered payload must fail approvalHash check before any fetch
  const tampered = {
    ...plan,
    payload: { ...plan.payload, email: "other@example.com" },
  };
  await assert.rejects(
    () =>
      adapter.execute(
        tampered,
        { approved: true, approvalHash: plan.approvalHash },
        {
          env: { COMPOSIO_API_KEY: "ak_test_key" },
          fetchImpl: async () => {
            throw new Error("fetch should not be called");
          },
        },
      ),
    /Approval hash does not match/,
  );

  // Valid approval executes Composio tool
  const expectedHash = await computeApprovalHash({
    adapter: plan.adapter,
    toolSlug: plan.toolSlug,
    destination: plan.destination,
    payload: plan.payload,
  });
  assert.equal(expectedHash, plan.approvalHash);

  const receipt = await adapter.execute(
    plan,
    { approved: true, approvalHash: plan.approvalHash },
    {
      env: { COMPOSIO_API_KEY: "ak_test_key" },
      fetchImpl: async (input, init) => {
        assert.ok(String(input).endsWith("/tools/execute/HUBSPOT_CREATE_CONTACT"));
        const body = JSON.parse(String(init?.body));
        assert.equal(body.connected_account_id, "ca_hubspot_1");
        assert.equal(body.arguments.email, "owner@example.com");
        return jsonResponse({
          successful: true,
          data: { id: "contact_42" },
          log_id: "log_42",
        });
      },
    },
  );
  assert.equal(receipt.executed, true);
  assert.equal(receipt.successful, true);
  assert.equal(receipt.logId, "log_42");
});

test("composioAdapter blocks credential-like payloads before preparation", async () => {
  const adapter = composioAdapter("google-drive");
  await assert.rejects(
    () =>
      adapter.prepare(sampleProject, {
        folderName: "Client sk-live-1234567890abcdef123456",
      }),
    /credential-like values/,
  );
});
