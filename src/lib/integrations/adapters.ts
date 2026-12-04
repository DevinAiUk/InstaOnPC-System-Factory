import type { FactoryProject } from "../factory/model";
import { packageFiles } from "../factory/export";
import { secretIssues } from "../factory/validation";
import {
  COMPOSIO_TOOLKITS,
  executeComposioTool,
  type ComposioAdapterName,
  type FetchLike,
} from "./composio";

export type AdapterName =
  | "google-drive"
  | "google-docs"
  | "notion"
  | "hubspot"
  | "make"
  | "n8n"
  | "zapier";

export interface DeliveryPlan {
  adapter: AdapterName;
  mode: "mock";
  status: "prepared";
  executed: false;
  requiresApproval: true;
  destination: string;
  files: string[];
  payload: unknown;
}

export interface IntegrationAdapter {
  prepare(project: FactoryProject): Promise<DeliveryPlan>;
  execute(plan: DeliveryPlan): Promise<never>;
}

export function mockAdapter(adapter: AdapterName): IntegrationAdapter {
  return {
    async prepare(p) {
      return {
        adapter,
        mode: "mock",
        status: "prepared",
        executed: false,
        requiresApproval: true,
        destination: "Operator must select and verify destination",
        files: Object.keys(packageFiles(p)),
        payload:
          adapter === "hubspot"
            ? {
                objectType: "contacts",
                mapping: { email: "lead.email", firstname: "lead.name" },
                connection: "unconfigured",
                consent: "required",
              }
            : { projectId: p.id, draftOnly: true },
      };
    },
    async execute() {
      throw new Error(
        "Mock adapter cannot write externally. Implement a server-authorized, idempotent connector with approval for the exact destination and payload.",
      );
    },
  };
}

export interface ComposioDeliveryOptions {
  connectedAccountId?: string;
  contactEmail?: string;
  contactFirstName?: string;
  contactLastName?: string;
  folderName?: string;
  parentFolderId?: string;
  documentTitle?: string;
  notionParentPageId?: string;
}

export interface ComposioDeliveryPlan {
  adapter: ComposioAdapterName;
  mode: "composio";
  status: "prepared";
  executed: false;
  requiresApproval: true;
  toolSlug: string;
  destination: string;
  connectedAccountId: string | null;
  files: string[];
  payload: Record<string, unknown>;
  approvalHash: string;
}

export interface ComposioDeliveryApproval {
  approved: boolean;
  approvalHash: string;
  connectedAccountId?: string;
}

export interface ComposioDeliveryReceipt {
  adapter: ComposioAdapterName;
  mode: "composio";
  executed: true;
  successful: boolean;
  toolSlug: string;
  destination: string;
  connectedAccountId: string;
  approvalHash: string;
  deliveredAt: string;
  logId?: string;
  providerResult: unknown;
  error?: string;
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`)
    .join(",")}}`;
}

export async function computeApprovalHash(input: {
  adapter: ComposioAdapterName;
  toolSlug: string;
  destination: string;
  payload: Record<string, unknown>;
}): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalStringify(input));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function buildDeliverySummaryMarkdown(project: FactoryProject): string {
  const sections = project.assets
    .filter((a) => ["offer", "sop", "report"].includes(a.kind))
    .map((a) => `## ${a.name} (${a.status})\n\n${a.body.trim()}`)
    .join("\n\n---\n\n");

  const header = [
    `# ${project.name} — Local Lead Engine Delivery Brief`,
    "",
    `- **Industry:** ${project.businessProfile?.industry || "Not specified"}`,
    `- **Location:** ${project.businessProfile?.city || "Not specified"}`,
    `- **Primary Goal:** ${project.businessProfile?.primaryGoal || "Not specified"}`,
    `- **Draft notice:** Prepared for operator & client review.`,
    "",
  ].join("\n");

  return `${header}\n${sections || "_No offer, SOP, or report assets drafted yet._"}`.slice(
    0,
    24_000,
  );
}

function buildComposioPayload(
  adapter: ComposioAdapterName,
  project: FactoryProject,
  options: ComposioDeliveryOptions,
): { destination: string; payload: Record<string, unknown> } {
  const businessName = project.name.trim();
  const city = project.businessProfile?.city?.trim() || "";
  const website = project.businessProfile?.url?.trim() || "";

  switch (adapter) {
    case "hubspot": {
      const email = options.contactEmail?.trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error(
          "HubSpot delivery requires a verified, consented contactEmail.",
        );
      }
      const firstName =
        options.contactFirstName?.trim() || businessName.split(/\s+/)[0] || businessName;
      const lastName = options.contactLastName?.trim() || "";
      const payload: Record<string, unknown> = {
        email,
        firstname: firstName,
        company: businessName,
      };
      if (lastName) payload.lastname = lastName;
      if (website) payload.website = website;
      if (city) payload.city = city;
      return {
        destination: `HubSpot CRM contact (${email})`,
        payload,
      };
    }

    case "google-drive": {
      const folderName =
        options.folderName?.trim() || `${businessName} - Local Lead Engine`;
      const payload: Record<string, unknown> = {
        name: folderName,
        mime_type: "application/vnd.google-apps.folder",
      };
      if (options.parentFolderId?.trim()) {
        payload.parent_id = options.parentFolderId.trim();
      }
      return {
        destination: options.parentFolderId?.trim()
          ? `Google Drive folder "${folderName}" in parent ${options.parentFolderId.trim()}`
          : `Google Drive folder "${folderName}"`,
        payload,
      };
    }

    case "google-docs": {
      const title =
        options.documentTitle?.trim() ||
        `${businessName} — Local Lead Engine Brief`;
      const markdownText = buildDeliverySummaryMarkdown(project);
      return {
        destination: `Google Docs document "${title}"`,
        payload: {
          title,
          markdown_text: markdownText,
        },
      };
    }

    case "notion": {
      const parentId = options.notionParentPageId?.trim();
      if (!parentId) {
        throw new Error(
          "Notion delivery requires a target notionParentPageId.",
        );
      }
      const title =
        options.documentTitle?.trim() ||
        `${businessName} — Local Lead Engine Delivery`;
      return {
        destination: `Notion page "${title}" under parent ${parentId}`,
        payload: {
          parent_id: parentId,
          title,
        },
      };
    }
  }
}

export interface ComposioIntegrationAdapter {
  prepare(
    project: FactoryProject,
    options?: ComposioDeliveryOptions,
  ): Promise<ComposioDeliveryPlan>;
  execute(
    plan: ComposioDeliveryPlan,
    approval: ComposioDeliveryApproval,
    runtimeOpts?: {
      env?: Record<string, string | undefined>;
      fetchImpl?: FetchLike;
    },
  ): Promise<ComposioDeliveryReceipt>;
}

export function composioAdapter(
  adapter: ComposioAdapterName,
): ComposioIntegrationAdapter {
  const meta = COMPOSIO_TOOLKITS[adapter];
  return {
    async prepare(project, options = {}) {
      const { destination, payload } = buildComposioPayload(
        adapter,
        project,
        options,
      );
      if (secretIssues(JSON.stringify(payload)).length > 0) {
        throw new Error(
          "Refusing to prepare delivery payload containing credential-like values.",
        );
      }
      const approvalHash = await computeApprovalHash({
        adapter,
        toolSlug: meta.defaultToolSlug,
        destination,
        payload,
      });
      return {
        adapter,
        mode: "composio",
        status: "prepared",
        executed: false,
        requiresApproval: true,
        toolSlug: meta.defaultToolSlug,
        destination,
        connectedAccountId: options.connectedAccountId?.trim() || null,
        files: Object.keys(packageFiles(project)),
        payload,
        approvalHash,
      };
    },

    async execute(plan, approval, runtimeOpts = {}) {
      if (!approval.approved) {
        throw new Error(
          "Explicit operator approval is required before executing external delivery.",
        );
      }
      if (plan.adapter !== adapter) {
        throw new Error(
          `Delivery plan adapter mismatch: expected ${adapter}, got ${plan.adapter}.`,
        );
      }
      const expectedHash = await computeApprovalHash({
        adapter: plan.adapter,
        toolSlug: plan.toolSlug,
        destination: plan.destination,
        payload: plan.payload,
      });
      if (
        !approval.approvalHash ||
        approval.approvalHash !== expectedHash ||
        plan.approvalHash !== expectedHash
      ) {
        throw new Error(
          "Approval hash does not match the prepared payload and destination. Re-prepare and review before executing.",
        );
      }
      if (secretIssues(JSON.stringify(plan.payload)).length > 0) {
        throw new Error(
          "Refusing to deliver payload containing credential-like values.",
        );
      }
      const connectedAccountId =
        approval.connectedAccountId?.trim() || plan.connectedAccountId?.trim();
      if (!connectedAccountId) {
        throw new Error(
          `No active Composio connected account for ${meta.label}. Connect ${meta.label} in Workspace settings first.`,
        );
      }

      const result = await executeComposioTool(plan.toolSlug, plan.payload, {
        connectedAccountId,
        env: runtimeOpts.env,
        fetchImpl: runtimeOpts.fetchImpl,
      });

      return {
        adapter,
        mode: "composio",
        executed: true,
        successful: result.successful,
        toolSlug: result.toolSlug,
        destination: plan.destination,
        connectedAccountId,
        approvalHash: expectedHash,
        deliveredAt: new Date().toISOString(),
        logId: result.logId,
        providerResult: result.data,
        error: result.error,
      };
    },
  };
}
