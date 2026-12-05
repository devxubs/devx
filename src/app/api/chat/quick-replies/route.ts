import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import {
   logAuditStandalone,
   auditActorFromContext,
   requestAuditContext,
} from "@src/lib/audit";
import {
   MAX_QUICK_REPLIES,
   QUICK_REPLIES_KEY,
   QuickReply,
   makeQuickReplyId,
   readQuickRepliesFromConfig,
   validateQuickReplyInput,
} from "@src/lib/quickReplies";

/**
 * Quick Replies API — the store-wide quick-reply list behind
 * Settings → Chat and the chat composer's lightning popover.
 *
 * Storage: the singleton settings row's customConfig
 * (customConfig.quickReplies) — the same home as
 * paymentMethods and the custom invoice templates, so no
 * schema change and no second store. (Before 2026-12-06 the
 * replies lived in each browser's localStorage, so they never
 * reached other users or devices.)
 *
 * Authorization:
 *   GET            — any active session (every role can view
 *                    and use quick replies in Chat).
 *   POST/PUT/DELETE — Admin only (auth context isAdmin: role
 *                    "System Admin" or the wildcard
 *                    permission). Enforced here, on the
 *                    server, for every management operation —
 *                    the Settings UI merely mirrors it.
 */

async function readRow() {
   return prisma.storeSetting.findUnique({
      where: { id: "default" },
      select: { customConfig: true },
   });
}

async function writeReplies(next: QuickReply[]): Promise<void> {
   const row = await readRow();
   // Prisma's JSON input typing rejects Record<string, unknown>
   // at this call site; the settings routes use `any` for the
   // same write (dataToUpdate in PUT /api/settings).
   const cfg: Record<string, any> =
      row?.customConfig &&
      typeof row.customConfig === "object" &&
      !Array.isArray(row.customConfig)
         ? { ...(row.customConfig as Record<string, any>) }
         : {};
   cfg[QUICK_REPLIES_KEY] = next;
   await prisma.storeSetting.upsert({
      where: { id: "default" },
      update: { customConfig: cfg },
      create: { id: "default", customConfig: cfg },
   });
}

const adminDenied = () =>
   NextResponse.json(
      {
         error: "Forbidden",
         message: "Only an administrator can manage quick replies.",
      },
      { status: 403 },
   );

export async function GET(request: NextRequest) {
   const gate = await requireActiveSession(request);
   if (gate instanceof NextResponse) return gate;
   const row = await readRow();
   return NextResponse.json({
      quickReplies: readQuickRepliesFromConfig(row?.customConfig),
   });
}

export async function POST(request: NextRequest) {
   const gate = await requireActiveSession(request);
   if (gate instanceof NextResponse) return gate;
   if (gate.isAdmin !== true) return adminDenied();

   let body: any;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json(
         { error: "Validation error", message: "Request body must be valid JSON." },
         { status: 400 },
      );
   }
   const verdict = validateQuickReplyInput(body ?? {});
   if (!verdict.ok) {
      return NextResponse.json(
         { error: "Validation error", message: verdict.message },
         { status: 400 },
      );
   }
   const row = await readRow();
   const current = readQuickRepliesFromConfig(row?.customConfig);
   if (current.length >= MAX_QUICK_REPLIES) {
      return NextResponse.json(
         {
            error: "Validation error",
            message: `At most ${MAX_QUICK_REPLIES} quick replies are allowed.`,
         },
         { status: 400 },
      );
   }
   const created: QuickReply = {
      id: makeQuickReplyId(),
      title: verdict.title,
      text: verdict.text,
   };
   const next = [...current, created];
   await writeReplies(next);
   await logAuditStandalone({
      actor: auditActorFromContext(gate),
      action: "CREATE",
      entityType: "SETTING",
      entityId: "default",
      summary: `Quick reply created (${created.id})`,
      ...requestAuditContext(request),
   });
   return NextResponse.json(
      { quickReply: created, quickReplies: next },
      { status: 201 },
   );
}

export async function PUT(request: NextRequest) {
   const gate = await requireActiveSession(request);
   if (gate instanceof NextResponse) return gate;
   if (gate.isAdmin !== true) return adminDenied();

   let body: any;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json(
         { error: "Validation error", message: "Request body must be valid JSON." },
         { status: 400 },
      );
   }
   const id = typeof body?.id === "string" ? body.id : "";
   if (!id) {
      return NextResponse.json(
         { error: "Validation error", message: "A quick reply id is required." },
         { status: 400 },
      );
   }
   const verdict = validateQuickReplyInput(body ?? {});
   if (!verdict.ok) {
      return NextResponse.json(
         { error: "Validation error", message: verdict.message },
         { status: 400 },
      );
   }
   const row = await readRow();
   const current = readQuickRepliesFromConfig(row?.customConfig);
   if (!current.some((q) => q.id === id)) {
      return NextResponse.json(
         { error: "Not found", message: "Quick reply not found." },
         { status: 404 },
      );
   }
   const updated: QuickReply = { id, title: verdict.title, text: verdict.text };
   const next = current.map((q) => (q.id === id ? updated : q));
   await writeReplies(next);
   await logAuditStandalone({
      actor: auditActorFromContext(gate),
      action: "UPDATE",
      entityType: "SETTING",
      entityId: "default",
      summary: `Quick reply updated (${id})`,
      ...requestAuditContext(request),
   });
   return NextResponse.json({ quickReply: updated, quickReplies: next });
}

export async function DELETE(request: NextRequest) {
   const gate = await requireActiveSession(request);
   if (gate instanceof NextResponse) return gate;
   if (gate.isAdmin !== true) return adminDenied();

   let id = request.nextUrl.searchParams.get("id") || "";
   if (!id) {
      try {
         const body = await request.json();
         if (typeof body?.id === "string") id = body.id;
      } catch {
         // No body — the query parameter is the other accepted form.
      }
   }
   if (!id) {
      return NextResponse.json(
         { error: "Validation error", message: "A quick reply id is required." },
         { status: 400 },
      );
   }
   const row = await readRow();
   const current = readQuickRepliesFromConfig(row?.customConfig);
   if (!current.some((q) => q.id === id)) {
      return NextResponse.json(
         { error: "Not found", message: "Quick reply not found." },
         { status: 404 },
      );
   }
   const next = current.filter((q) => q.id !== id);
   await writeReplies(next);
   await logAuditStandalone({
      actor: auditActorFromContext(gate),
      action: "DELETE",
      entityType: "SETTING",
      entityId: "default",
      summary: `Quick reply deleted (${id})`,
      ...requestAuditContext(request),
   });
   return NextResponse.json({ quickReplies: next });
}
