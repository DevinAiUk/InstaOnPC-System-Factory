import { NextResponse } from "next/server";
import { z } from "zod";
import { body } from "@/lib/factory/http";
import { getProject } from "@/lib/factory/repository";
import { composioAdapter } from "@/lib/integrations/adapters";
import {
  composioConfigured,
  getAdapterConnectionStatuses,
} from "@/lib/integrations/composio";

export const dynamic = "force-dynamic";

const adapterSchema = z.enum([
  "hubspot",
  "google-drive",
  "google-docs",
  "notion",
]);

const optionsSchema = z
  .object({
    contactEmail: z.string().max(254).optional(),
    contactFirstName: z.string().max(120).optional(),
    contactLastName: z.string().max(120).optional(),
    folderName: z.string().max(200).optional(),
    parentFolderId: z.string().max(200).optional(),
    documentTitle: z.string().max(200).optional(),
    notionParentPageId: z.string().max(200).optional(),
  })
  .default({});

const deliverSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("prepare"),
    projectId: z.string().min(1).max(120),
    adapter: adapterSchema,
    options: optionsSchema,
  }),
  z.object({
    mode: z.literal("execute"),
    projectId: z.string().min(1).max(120),
    adapter: adapterSchema,
    options: optionsSchema,
    approved: z.literal(true),
    approvalHash: z.string().regex(/^[a-f0-9]{64}$/i, "Invalid approval hash"),
  }),
]);

export async function POST(req: Request) {
  try {
    const parsed = deliverSchema.parse(await body(req));
    const project = await getProject(parsed.projectId);
    if (!project) {
      return NextResponse.json(
        { error: "Project not found" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }

    const status = await getAdapterConnectionStatuses();
    const adapterStatus = status.adapters.find(
      (a) => a.adapter === parsed.adapter,
    );
    const activeAccountId = adapterStatus?.connected
      ? adapterStatus.connectedAccountId ?? undefined
      : undefined;

    const adapter = composioAdapter(parsed.adapter);
    const plan = await adapter.prepare(project, {
      ...parsed.options,
      connectedAccountId: activeAccountId,
    });

    if (parsed.mode === "prepare") {
      return NextResponse.json(
        {
          configured: status.configured,
          connected: Boolean(activeAccountId),
          plan,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (!composioConfigured()) {
      return NextResponse.json(
        {
          error:
            "Composio is not configured. Set COMPOSIO_API_KEY on the server.",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    if (!activeAccountId) {
      return NextResponse.json(
        {
          error: `${adapterStatus?.label ?? parsed.adapter} is not connected in Composio. Connect it in Workspace settings first.`,
        },
        { status: 409, headers: { "Cache-Control": "no-store" } },
      );
    }

    const receipt = await adapter.execute(plan, {
      approved: parsed.approved,
      approvalHash: parsed.approvalHash,
      connectedAccountId: activeAccountId,
    });

    return NextResponse.json(
      { receipt },
      {
        status: receipt.successful ? 200 : 502,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "Invalid delivery request." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    const message =
      err instanceof Error ? err.message : "Delivery request failed.";
    const status = message.includes("Approval hash")
      ? 409
      : message.includes("requires") ||
          message.includes("credential") ||
          message.includes("Invalid")
        ? 400
        : 503;
    return NextResponse.json(
      { error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
