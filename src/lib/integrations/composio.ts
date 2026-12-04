export type ComposioAdapterName =
  | "hubspot"
  | "google-drive"
  | "google-docs"
  | "notion";

export interface ComposioToolkitMeta {
  adapter: ComposioAdapterName;
  label: string;
  toolkitSlug: string;
  defaultToolSlug: string;
  authConfigEnvVar: string;
  description: string;
}

export const COMPOSIO_TOOLKITS: Record<
  ComposioAdapterName,
  ComposioToolkitMeta
> = {
  hubspot: {
    adapter: "hubspot",
    label: "HubSpot",
    toolkitSlug: "hubspot",
    defaultToolSlug: "HUBSPOT_CREATE_CONTACT",
    authConfigEnvVar: "COMPOSIO_AUTH_CONFIG_HUBSPOT",
    description: "Create a consented CRM contact from verified intake details.",
  },
  "google-drive": {
    adapter: "google-drive",
    label: "Google Drive",
    toolkitSlug: "googledrive",
    defaultToolSlug: "GOOGLEDRIVE_CREATE_FILE_OR_FOLDER",
    authConfigEnvVar: "COMPOSIO_AUTH_CONFIG_GOOGLEDRIVE",
    description: "Create a client delivery folder in Google Drive.",
  },
  "google-docs": {
    adapter: "google-docs",
    label: "Google Docs",
    toolkitSlug: "googledocs",
    defaultToolSlug: "GOOGLEDOCS_CREATE_DOCUMENT_MARKDOWN",
    authConfigEnvVar: "COMPOSIO_AUTH_CONFIG_GOOGLEDOCS",
    description: "Create a formatted client brief document in Google Docs.",
  },
  notion: {
    adapter: "notion",
    label: "Notion",
    toolkitSlug: "notion",
    defaultToolSlug: "NOTION_CREATE_NOTION_PAGE",
    authConfigEnvVar: "COMPOSIO_AUTH_CONFIG_NOTION",
    description: "Create a delivery handoff page under a Notion parent page.",
  },
};

export const COMPOSIO_ADAPTER_NAMES = Object.keys(
  COMPOSIO_TOOLKITS,
) as ComposioAdapterName[];

export function isComposioAdapter(
  value: string,
): value is ComposioAdapterName {
  return Object.prototype.hasOwnProperty.call(COMPOSIO_TOOLKITS, value);
}

export interface ComposioConfig {
  apiKey: string;
  userId: string;
  baseUrl: string;
}

export interface ConnectedAccountSummary {
  id: string;
  toolkitSlug: string;
  status: string;
  userId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdapterConnectionStatus {
  adapter: ComposioAdapterName;
  label: string;
  toolkitSlug: string;
  defaultToolSlug: string;
  description: string;
  connected: boolean;
  status: string;
  connectedAccountId: string | null;
}

export interface ConnectLinkResult {
  adapter: ComposioAdapterName;
  toolkitSlug: string;
  redirectUrl: string;
  connectedAccountId: string;
  expiresAt?: string;
}

export interface ToolExecutionResult {
  successful: boolean;
  toolSlug: string;
  data: unknown;
  error?: string;
  logId?: string;
}

export type FetchLike = typeof fetch;

const DEFAULT_BASE_URL = "https://backend.composio.dev/api/v3";
const DEFAULT_USER_ID = "single-operator";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RETRIES = 3;

export function composioConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.COMPOSIO_API_KEY?.trim());
}

export function getComposioConfig(
  env: Record<string, string | undefined> = process.env,
): ComposioConfig {
  const apiKey = env.COMPOSIO_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Composio is not configured. Set COMPOSIO_API_KEY on the server.",
    );
  }
  const userId = env.COMPOSIO_USER_ID?.trim() || DEFAULT_USER_ID;
  const rawBase = env.COMPOSIO_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const baseUrl = rawBase.replace(/\/+$/, "");
  return { apiKey, userId, baseUrl };
}

function v31BaseUrl(baseUrl: string): string {
  if (baseUrl.endsWith("/api/v3")) {
    return `${baseUrl.slice(0, -"/api/v3".length)}/api/v3.1`;
  }
  return baseUrl;
}

function redactErrorText(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .replace(/(ak|sk|pk)_[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .slice(0, 240);
}

async function composioFetch<T>(
  url: string,
  init: RequestInit,
  config: ComposioConfig,
  fetchImpl: FetchLike = fetch,
): Promise<T> {
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetchImpl(url, {
        ...init,
        headers: {
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          "x-api-key": config.apiKey,
          ...(init.headers || {}),
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (res.status === 429 || res.status >= 500) {
        const bodyText = await res.text().catch(() => "");
        lastError = new Error(
          `Composio API returned ${res.status}: ${redactErrorText(bodyText || res.statusText)}`,
        );
        if (attempt < MAX_RETRIES) {
          await new Promise((r) => setTimeout(r, 200 * attempt));
          continue;
        }
        throw lastError;
      }

      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        throw new Error(
          `Composio request failed (${res.status}): ${redactErrorText(bodyText || res.statusText)}`,
        );
      }

      if (res.status === 204) {
        return {} as T;
      }
      return (await res.json()) as T;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const isRetryable =
        attempt < MAX_RETRIES &&
        (lastError.name === "TimeoutError" ||
          lastError.name === "AbortError" ||
          lastError.message.includes("returned 429") ||
          lastError.message.includes("returned 5"));
      if (isRetryable) {
        await new Promise((r) => setTimeout(r, 200 * attempt));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError ?? new Error("Composio request failed.");
}

function normalizeAccount(raw: Record<string, unknown>): ConnectedAccountSummary | null {
  const id = typeof raw.id === "string" ? raw.id : typeof raw.nanoid === "string" ? raw.nanoid : "";
  if (!id) return null;
  const toolkitObj =
    raw.toolkit && typeof raw.toolkit === "object"
      ? (raw.toolkit as Record<string, unknown>)
      : undefined;
  const toolkitSlug = String(
    toolkitObj?.slug ?? raw.toolkit_slug ?? raw.appName ?? "",
  ).toLowerCase();
  const status = String(raw.status ?? "UNKNOWN").toUpperCase();
  return {
    id,
    toolkitSlug,
    status,
    userId: typeof raw.user_id === "string" ? raw.user_id : undefined,
    createdAt: typeof raw.created_at === "string" ? raw.created_at : undefined,
    updatedAt: typeof raw.updated_at === "string" ? raw.updated_at : undefined,
  };
}

export async function listConnectedAccounts(
  opts: {
    toolkitSlugs?: string[];
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
  } = {},
): Promise<ConnectedAccountSummary[]> {
  const config = getComposioConfig(opts.env);
  const params = new URLSearchParams();
  params.append("user_ids", config.userId);
  for (const slug of opts.toolkitSlugs ?? []) {
    params.append("toolkit_slugs", slug);
  }
  params.set("limit", "100");
  const data = await composioFetch<{ items?: Record<string, unknown>[] }>(
    `${config.baseUrl}/connected_accounts?${params.toString()}`,
    { method: "GET" },
    config,
    opts.fetchImpl,
  );
  const items = Array.isArray(data.items) ? data.items : [];
  return items
    .map(normalizeAccount)
    .filter((item): item is ConnectedAccountSummary => item !== null);
}

export async function getAdapterConnectionStatuses(
  opts: {
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
  } = {},
): Promise<{
  configured: boolean;
  userId: string;
  adapters: AdapterConnectionStatus[];
}> {
  const env = opts.env ?? process.env;
  if (!composioConfigured(env)) {
    return {
      configured: false,
      userId: env.COMPOSIO_USER_ID?.trim() || DEFAULT_USER_ID,
      adapters: COMPOSIO_ADAPTER_NAMES.map((adapter) => {
        const meta = COMPOSIO_TOOLKITS[adapter];
        return {
          adapter,
          label: meta.label,
          toolkitSlug: meta.toolkitSlug,
          defaultToolSlug: meta.defaultToolSlug,
          description: meta.description,
          connected: false,
          status: "UNCONFIGURED",
          connectedAccountId: null,
        };
      }),
    };
  }

  const config = getComposioConfig(env);
  const accounts = await listConnectedAccounts({
    toolkitSlugs: COMPOSIO_ADAPTER_NAMES.map(
      (name) => COMPOSIO_TOOLKITS[name].toolkitSlug,
    ),
    env,
    fetchImpl: opts.fetchImpl,
  });

  const adapters = COMPOSIO_ADAPTER_NAMES.map((adapter) => {
    const meta = COMPOSIO_TOOLKITS[adapter];
    const matching = accounts.filter((a) => a.toolkitSlug === meta.toolkitSlug);
    const active = matching.find((a) => a.status === "ACTIVE");
    const chosen = active ?? matching[0];
    return {
      adapter,
      label: meta.label,
      toolkitSlug: meta.toolkitSlug,
      defaultToolSlug: meta.defaultToolSlug,
      description: meta.description,
      connected: Boolean(active),
      status: chosen?.status ?? "NOT_CONNECTED",
      connectedAccountId: chosen?.id ?? null,
    };
  });

  return {
    configured: true,
    userId: config.userId,
    adapters,
  };
}

export async function resolveAuthConfigId(
  adapter: ComposioAdapterName,
  opts: {
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
  } = {},
): Promise<string> {
  const env = opts.env ?? process.env;
  const meta = COMPOSIO_TOOLKITS[adapter];
  const explicit = env[meta.authConfigEnvVar]?.trim();
  if (explicit) return explicit;

  const config = getComposioConfig(env);
  const params = new URLSearchParams({
    toolkit_slug: meta.toolkitSlug,
    limit: "20",
  });
  const list = await composioFetch<{
    items?: Array<{ id?: string; status?: string; is_composio_managed?: boolean }>;
  }>(
    `${config.baseUrl}/auth_configs?${params.toString()}`,
    { method: "GET" },
    config,
    opts.fetchImpl,
  );

  const items = Array.isArray(list.items) ? list.items : [];
  const enabled =
    items.find((i) => i.id && i.status === "ENABLED") ??
    items.find((i) => i.id);
  if (enabled?.id) return enabled.id;

  const created = await composioFetch<{
    auth_config?: { id?: string };
    id?: string;
  }>(
    `${v31BaseUrl(config.baseUrl)}/auth_configs`,
    {
      method: "POST",
      body: JSON.stringify({
        toolkit: { slug: meta.toolkitSlug },
        auth_config: {
          name: `InstaOnPC ${meta.label}`,
          type: "use_composio_managed_auth",
        },
      }),
    },
    config,
    opts.fetchImpl,
  );

  const createdId = created.auth_config?.id ?? created.id;
  if (!createdId) {
    throw new Error(
      `Could not resolve or create a Composio auth config for ${meta.label}.`,
    );
  }
  return createdId;
}

export async function createConnectLink(
  adapter: ComposioAdapterName,
  opts: {
    callbackUrl?: string;
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
  } = {},
): Promise<ConnectLinkResult> {
  const config = getComposioConfig(opts.env);
  const meta = COMPOSIO_TOOLKITS[adapter];
  const authConfigId = await resolveAuthConfigId(adapter, opts);

  const payload: Record<string, unknown> = {
    auth_config_id: authConfigId,
    user_id: config.userId,
  };
  if (opts.callbackUrl) {
    payload.callback_url = opts.callbackUrl;
  }

  const res = await composioFetch<{
    redirect_url?: string;
    connected_account_id?: string;
    expires_at?: string;
  }>(
    `${config.baseUrl}/connected_accounts/link`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    config,
    opts.fetchImpl,
  );

  if (!res.redirect_url || !res.connected_account_id) {
    throw new Error(
      `Composio did not return a valid connection link for ${meta.label}.`,
    );
  }

  return {
    adapter,
    toolkitSlug: meta.toolkitSlug,
    redirectUrl: res.redirect_url,
    connectedAccountId: res.connected_account_id,
    expiresAt: res.expires_at,
  };
}

export async function disconnectAccount(
  connectedAccountId: string,
  opts: {
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
  } = {},
): Promise<{ disconnected: true; connectedAccountId: string }> {
  const id = connectedAccountId.trim();
  if (!id || !/^[A-Za-z0-9_-]{4,120}$/.test(id)) {
    throw new Error("Invalid connectedAccountId.");
  }
  const config = getComposioConfig(opts.env);
  await composioFetch<unknown>(
    `${config.baseUrl}/connected_accounts/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    config,
    opts.fetchImpl,
  );
  return { disconnected: true, connectedAccountId: id };
}

export async function executeComposioTool(
  toolSlug: string,
  args: Record<string, unknown>,
  opts: {
    connectedAccountId?: string;
    env?: Record<string, string | undefined>;
    fetchImpl?: FetchLike;
  } = {},
): Promise<ToolExecutionResult> {
  if (!/^[A-Z0-9_]{3,120}$/.test(toolSlug)) {
    throw new Error("Invalid Composio tool slug.");
  }
  const config = getComposioConfig(opts.env);
  const body: Record<string, unknown> = {
    user_id: config.userId,
    arguments: args,
  };
  if (opts.connectedAccountId) {
    body.connected_account_id = opts.connectedAccountId;
  }

  const res = await composioFetch<{
    successful?: boolean;
    data?: unknown;
    error?: string | null;
    log_id?: string;
  }>(
    `${config.baseUrl}/tools/execute/${encodeURIComponent(toolSlug)}`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
    config,
    opts.fetchImpl,
  );

  return {
    successful: res.successful !== false && !res.error,
    toolSlug,
    data: res.data ?? null,
    error: res.error ?? undefined,
    logId: res.log_id,
  };
}
