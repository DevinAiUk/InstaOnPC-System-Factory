"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  RefreshCw,
  Send,
  Unlink,
} from "lucide-react";
import type { FactoryProject } from "@/lib/factory/model";
import type {
  AdapterConnectionStatus,
  ComposioAdapterName,
} from "@/lib/integrations/composio";
import type {
  ComposioDeliveryPlan,
  ComposioDeliveryReceipt,
} from "@/lib/integrations/adapters";

interface ComposioStatusResponse {
  configured: boolean;
  userId: string;
  adapters: AdapterConnectionStatus[];
  error?: string;
}

const SPEC_ONLY_ADAPTERS = [
  {
    name: "Make",
    description:
      "Download a Make implementation specification from the Export center.",
  },
  {
    name: "n8n",
    description:
      "Export workflow field maps and recovery rules for n8n implementation.",
  },
  {
    name: "Zapier",
    description:
      "Export trigger/action specifications for manual Zapier setup.",
  },
];

function statusLabel(status: string, connected: boolean): string {
  if (connected) return "Connected";
  if (status === "UNCONFIGURED") return "Set COMPOSIO_API_KEY";
  if (status === "INITIALIZING" || status === "INITIATED") return "Authorizing";
  return "Not connected";
}

export function ComposioSettingsPanel() {
  const [data, setData] = useState<ComposioStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAdapter, setBusyAdapter] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState<{
    label: string;
    url: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/integrations/composio", {
        cache: "no-store",
      });
      const json = (await res.json()) as ComposioStatusResponse;
      if (!res.ok) throw new Error(json.error || "Could not load status.");
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load Composio status.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleConnect(adapter: AdapterConnectionStatus) {
    setBusyAdapter(adapter.adapter);
    setError(null);
    setPendingLink(null);
    try {
      const res = await fetch("/api/integrations/composio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect",
          adapter: adapter.adapter,
          callbackPath: `/settings?composio=${adapter.adapter}`,
        }),
      });
      const json = (await res.json()) as {
        link?: { redirectUrl: string };
        error?: string;
      };
      if (!res.ok || !json.link?.redirectUrl) {
        throw new Error(json.error || "Could not create Composio auth link.");
      }
      setPendingLink({ label: adapter.label, url: json.link.redirectUrl });
      window.open(json.link.redirectUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not start Composio OAuth.",
      );
    } finally {
      setBusyAdapter(null);
    }
  }

  async function handleDisconnect(adapter: AdapterConnectionStatus) {
    if (!adapter.connectedAccountId) return;
    setBusyAdapter(adapter.adapter);
    setError(null);
    try {
      const res = await fetch("/api/integrations/composio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "disconnect",
          connectedAccountId: adapter.connectedAccountId,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not disconnect.");
      await load();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not disconnect account.",
      );
    } finally {
      setBusyAdapter(null);
    }
  }

  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>Integration adapters (Composio)</h2>
        </div>
        <div className="button-row">
          <span
            className={`status ${data?.configured ? "approved" : "draft"}`}
          >
            {loading
              ? "Checking Composio..."
              : data?.configured
                ? `Composio active (${data.userId})`
                : "Mock mode · COMPOSIO_API_KEY not set"}
          </span>
          <button
            type="button"
            className="button"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="notice">{error}</div>}

      {pendingLink && (
        <div className="notice">
          Complete {pendingLink.label} authorization in the opened tab, then
          click Refresh.{" "}
          <a
            href={pendingLink.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{ textDecoration: "underline" }}
          >
            Open authorization link
          </a>
        </div>
      )}

      <div className="integration-grid">
        {(data?.adapters ?? []).map((item) => (
          <div className="integration-card" key={item.adapter}>
            <span className="integration-monogram">{item.label[0]}</span>
            <h3>{item.label}</h3>
            <span
              className={`status ${item.connected ? "approved" : "draft"}`}
            >
              {statusLabel(item.status, item.connected)}
            </span>
            <p>{item.description}</p>
            <div className="button-row" style={{ marginTop: 10 }}>
              {data?.configured ? (
                item.connected ? (
                  <button
                    type="button"
                    className="button"
                    disabled={busyAdapter === item.adapter}
                    onClick={() => void handleDisconnect(item)}
                  >
                    <Unlink size={14} />
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button primary"
                    disabled={busyAdapter === item.adapter}
                    onClick={() => void handleConnect(item)}
                  >
                    <Link2 size={14} />
                    {busyAdapter === item.adapter
                      ? "Creating link..."
                      : "Connect via Composio"}
                  </button>
                )
              ) : (
                <small>Set COMPOSIO_API_KEY on the server to connect.</small>
              )}
            </div>
          </div>
        ))}

        {SPEC_ONLY_ADAPTERS.map((item) => (
          <div className="integration-card" key={item.name}>
            <span className="integration-monogram">{item.name[0]}</span>
            <h3>{item.name}</h3>
            <span className="status draft">Spec export only</span>
            <p>{item.description}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ComposioDeliveryPanel({
  project,
}: {
  project: FactoryProject;
}) {
  const [status, setStatus] = useState<ComposioStatusResponse | null>(null);
  const [adapter, setAdapter] = useState<ComposioAdapterName>("google-docs");
  const [contactEmail, setContactEmail] = useState("");
  const [contactFirstName, setContactFirstName] = useState("");
  const [contactLastName, setContactLastName] = useState("");
  const [folderName, setFolderName] = useState(
    `${project.name} - Local Lead Engine`,
  );
  const [parentFolderId, setParentFolderId] = useState("");
  const [documentTitle, setDocumentTitle] = useState(
    `${project.name} — Local Lead Engine Brief`,
  );
  const [notionParentPageId, setNotionParentPageId] = useState("");
  const [plan, setPlan] = useState<ComposioDeliveryPlan | null>(null);
  const [approved, setApproved] = useState(false);
  const [receipt, setReceipt] = useState<ComposioDeliveryReceipt | null>(null);
  const [busy, setBusy] = useState<"prepare" | "execute" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/integrations/composio", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: ComposioStatusResponse) => setStatus(j))
      .catch(() => {});
  }, []);

  const currentAdapter = status?.adapters.find((a) => a.adapter === adapter);

  function buildOptions() {
    return {
      contactEmail: contactEmail.trim() || undefined,
      contactFirstName: contactFirstName.trim() || undefined,
      contactLastName: contactLastName.trim() || undefined,
      folderName: folderName.trim() || undefined,
      parentFolderId: parentFolderId.trim() || undefined,
      documentTitle: documentTitle.trim() || undefined,
      notionParentPageId: notionParentPageId.trim() || undefined,
    };
  }

  async function handlePrepare() {
    setBusy("prepare");
    setError(null);
    setReceipt(null);
    setApproved(false);
    try {
      const res = await fetch("/api/integrations/composio/deliver", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "prepare",
          projectId: project.id,
          adapter,
          options: buildOptions(),
        }),
      });
      const json = (await res.json()) as {
        plan?: ComposioDeliveryPlan;
        error?: string;
      };
      if (!res.ok || !json.plan) {
        throw new Error(json.error || "Could not prepare delivery payload.");
      }
      setPlan(json.plan);
    } catch (err) {
      setPlan(null);
      setError(
        err instanceof Error ? err.message : "Could not prepare payload.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleExecute() {
    if (!plan || !approved) return;
    setBusy("execute");
    setError(null);
    try {
      const res = await fetch("/api/integrations/composio/deliver", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "execute",
          projectId: project.id,
          adapter,
          options: buildOptions(),
          approved: true,
          approvalHash: plan.approvalHash,
        }),
      });
      const json = (await res.json()) as {
        receipt?: ComposioDeliveryReceipt;
        error?: string;
      };
      if (!res.ok || !json.receipt) {
        throw new Error(json.error || "Composio delivery failed.");
      }
      setReceipt(json.receipt);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delivery failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel padded">
      <div className="section-heading">
        <h2>Composio delivery (HubSpot, Google Drive, Google Docs & Notion)</h2>
        <span
          className={`status ${currentAdapter?.connected ? "approved" : "draft"}`}
        >
          {currentAdapter?.connected
            ? `${currentAdapter.label} connected`
            : status?.configured
              ? `${currentAdapter?.label ?? "Adapter"} not connected`
              : "Composio not configured"}
        </span>
      </div>
      <p>
        Prepare an exact delivery payload, inspect the destination and SHA-256
        approval hash, and approve before any external write runs through
        Composio.
      </p>

      <div className="form-grid" style={{ marginTop: 12 }}>
        <label>
          <span>Destination adapter</span>
          <select
            value={adapter}
            onChange={(e) => {
              setAdapter(e.target.value as ComposioAdapterName);
              setPlan(null);
              setApproved(false);
              setReceipt(null);
              setError(null);
            }}
          >
            <option value="google-docs">Google Docs (Client brief)</option>
            <option value="google-drive">Google Drive (Delivery folder)</option>
            <option value="notion">Notion (Handoff page)</option>
            <option value="hubspot">HubSpot (Consented contact)</option>
          </select>
        </label>

        {adapter === "hubspot" && (
          <>
            <label>
              <span>Consented contact email</span>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => {
                  setContactEmail(e.target.value);
                  setPlan(null);
                }}
                placeholder="owner@business.com"
              />
            </label>
            <label>
              <span>First name (optional)</span>
              <input
                value={contactFirstName}
                onChange={(e) => {
                  setContactFirstName(e.target.value);
                  setPlan(null);
                }}
                placeholder={project.name.split(/\s+/)[0]}
              />
            </label>
            <label>
              <span>Last name (optional)</span>
              <input
                value={contactLastName}
                onChange={(e) => {
                  setContactLastName(e.target.value);
                  setPlan(null);
                }}
              />
            </label>
          </>
        )}

        {adapter === "google-drive" && (
          <>
            <label>
              <span>Folder name</span>
              <input
                value={folderName}
                onChange={(e) => {
                  setFolderName(e.target.value);
                  setPlan(null);
                }}
              />
            </label>
            <label>
              <span>Parent folder ID (optional)</span>
              <input
                value={parentFolderId}
                onChange={(e) => {
                  setParentFolderId(e.target.value);
                  setPlan(null);
                }}
                placeholder="Leave blank for Drive root"
              />
            </label>
          </>
        )}

        {adapter === "google-docs" && (
          <label>
            <span>Document title</span>
            <input
              value={documentTitle}
              onChange={(e) => {
                setDocumentTitle(e.target.value);
                setPlan(null);
              }}
            />
          </label>
        )}

        {adapter === "notion" && (
          <>
            <label>
              <span>Notion parent page ID</span>
              <input
                value={notionParentPageId}
                onChange={(e) => {
                  setNotionParentPageId(e.target.value);
                  setPlan(null);
                }}
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              />
            </label>
            <label>
              <span>Page title</span>
              <input
                value={documentTitle}
                onChange={(e) => {
                  setDocumentTitle(e.target.value);
                  setPlan(null);
                }}
              />
            </label>
          </>
        )}
      </div>

      <div className="button-row" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="button"
          onClick={() => void handlePrepare()}
          disabled={busy !== null}
        >
          {busy === "prepare" ? "Preparing..." : "Prepare delivery payload"}
        </button>
        {!currentAdapter?.connected && (
          <a className="button" href="/settings">
            <ExternalLink size={15} />
            Manage Composio connections
          </a>
        )}
      </div>

      {error && (
        <div className="notice" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}

      {plan && (
        <div style={{ marginTop: 14 }}>
          <p>
            <strong>Destination:</strong> {plan.destination}
            <br />
            <strong>Tool:</strong> <code>{plan.toolSlug}</code>
            <br />
            <strong>Approval SHA-256:</strong>{" "}
            <code>{plan.approvalHash.slice(0, 24)}…</code>
          </p>
          <pre
            style={{
              maxHeight: 220,
              overflow: "auto",
              padding: 12,
              borderRadius: 8,
              background: "var(--surface-muted, #f4f5f6)",
              fontSize: 12,
            }}
          >
            {JSON.stringify(plan.payload, null, 2)}
          </pre>
          <label className="ack-check" style={{ marginTop: 10 }}>
            <input
              type="checkbox"
              checked={approved}
              onChange={(e) => setApproved(e.target.checked)}
            />
            I have reviewed the exact destination and payload above and approve
            this external write.
          </label>
          <div className="button-row" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="button primary"
              disabled={!approved || !currentAdapter?.connected || busy !== null}
              onClick={() => void handleExecute()}
            >
              <Send size={15} />
              {busy === "execute"
                ? "Delivering..."
                : "Approve & deliver via Composio"}
            </button>
          </div>
        </div>
      )}

      {receipt && (
        <div className="notice" style={{ marginTop: 14 }}>
          <CheckCircle2 size={16} style={{ verticalAlign: "middle" }} />{" "}
          <strong>Delivered via {receipt.toolSlug}</strong> at{" "}
          {receipt.deliveredAt}
          {receipt.logId ? ` (log ${receipt.logId})` : ""}.
        </div>
      )}
    </section>
  );
}
