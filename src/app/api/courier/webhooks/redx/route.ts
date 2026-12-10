import { NextRequest, NextResponse } from "next/server";
import { getClientIp, hitRateLimit } from "@src/lib/rateLimit";
import {
   parseRedxWebhook,
   processRedxWebhook,
   verifyRedxWebhookToken,
   recordWebhookOutcome,
} from "@src/lib/courier/webhook";
import { prisma } from "@src/lib/prisma";

// REDX status webhook (Phase 3 Step 2). Documented scheme:
// callback URL carries credentials in query parameters
// (?token=<token>); the token is REDX_WEBHOOK_TOKEN, compared
// in constant time, never logged or returned. Without the env
// token the endpoint is closed (503). Unknown shipments are
// rejected without detail. Dedup + monotonic state handling is
// shared with the Steadfast webhook (webhook.ts).

export async function POST(request: NextRequest) {
   const expected = process.env.REDX_WEBHOOK_TOKEN?.trim();
   if (!expected) {
      return NextResponse.json(
         { error: "Webhook not configured." },
         { status: 503 },
      );
   }
   const limit = hitRateLimit(
      `redx-webhook:${getClientIp(request)}`,
      120,
      60_000,
   );
   if (!limit.allowed) {
      return NextResponse.json(
         { error: "Too many requests." },
         { status: 429 },
      );
   }
   if (
      !verifyRedxWebhookToken(
         request.nextUrl.searchParams.get("token"),
         expected,
      )
   ) {
      await recordWebhookOutcome(prisma, "redx", "rejected_auth");
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
   }
   let body: unknown;
   try {
      body = await request.json();
   } catch {
      await recordWebhookOutcome(prisma, "redx", "invalid_payload");
      return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
   }
   const payload = parseRedxWebhook(body);
   if (!payload) {
      await recordWebhookOutcome(prisma, "redx", "invalid_payload");
      return NextResponse.json(
         { error: "Invalid webhook payload." },
         { status: 400 },
      );
   }
   let result;
   try {
      result = await processRedxWebhook(payload);
   } catch {
      // Dead-letter visibility; recovery is refresh/reconcile,
      // never payload replay. No payload/token is stored.
      await recordWebhookOutcome(prisma, "redx", "processing_failed", payload.consignmentId);
      return NextResponse.json(
         { error: "Webhook processing failed." },
         { status: 500 },
      );
   }
   if (result.outcome === "unknown_shipment") {
      return NextResponse.json(
         { error: "Unknown shipment." },
         { status: 404 },
      );
   }
   return NextResponse.json({ ok: true, outcome: result.outcome });
}
