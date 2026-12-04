import { NextResponse } from "next/server";
import { z } from "zod";
import { body } from "@/lib/factory/http";
import {
  composioConfigured,
  createConnectLink,
  disconnectAccount,
  getAdapterConnectionStatuses,
} from "@/lib/integrations/composio";

export const dynamic = "force-dynamic";

const adapterSchema = z.enum([
  "hubspot",
  "google-drive",
  "google-docs",
  "notion",
]);

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("connect"),
    adapter: adapterSchema,
    callbackPath: z
      .string()
      .max(300)
      .regex(/^\/[A-Za-z0-9/_-]*(\?[A-Za-z0-9_=&%-]*)?$/, "Invalid callbackPath")
      .optional(),
  }),
  z.object({
    action: z.literal("disconnect"),
    connectedAccountId: z.string().min(4).max(120),
  }),
]);

export async function GET() {
  try {
    const status = await getAdapterConnectionStatuses();
    return NextResponse.json(status, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not load Composio status.";
    return NextResponse.json(
      { error: message },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function POST(req: Request) {
  try {
    if (!composioConfigured()) {
      return NextResponse.json(
        {
          error:
            "Composio is not configured. Set COMPOSIO_API_KEY on the server.",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    const parsed = postSchema.parse(await body(req));

    if (parsed.action === "connect") {
      const origin = new URL(req.url).origin;
      const callbackUrl = parsed.callbackPath
        ? `${origin}${parsed.callbackPath}`
        : `${origin}/settings?composio=${encodeURIComponent(parsed.adapter)}`;
      const link = await createConnectLink(parsed.adapter, { callbackUrl });
      return NextResponse.json(
        { link },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    }

    const result = await disconnectAccount(parsed.connectedAccountId);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "Invalid request payload." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    const message =
      err instanceof Error ? err.message : "Composio request failed.";
    const status = message.includes("Invalid") ? 400 : 503;
    return NextResponse.json(
      { error: message },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }
}
