import { NextRequest, NextResponse } from "next/server";
import { getClientIp, hitRateLimit } from "@src/lib/rateLimit";
import {
   parseSteadfastWebhook,
   processSteadfastWebhook,
   verifyWebhookToken,
   recordWebhookOutcome,
} from "@src/lib/courier/webhook";
import { prisma } from "@src/lib/prisma";

// Steadfast status webhook (Phase C3). Bearer-token auth against
// STEADFAST_WEBHOOK_TOKEN; without the env token the endpoint is
// closed (503). Unknown shipments are rejected without detail.

export async function POST(request: NextRequest) {
   const expected = process.env.STEADFAST_WEBHOOK_TOKEN?.trim();
   if (!expected) {
      return NextResponse.json(
         { error: "Webhook not configured." },
         { status: 503 },
      );
   }
   const limit = hitRateLimit(
      `steadfast-webhook:${getClientIp(request)}`,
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
      !verifyWebhookToken(request.headers.get("authorization"), expected)
   ) {
      await recordWebhookOutcome(prisma, "steadfast", "rejected_auth");
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
   }
   let body: unknown;
   try {
      body = await request.json();
   } catch {
      await recordWebhookOutcome(prisma, "steadfast", "invalid_payload");
      return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
   }
   const payload = parseSteadfastWebhook(body);
   if (!payload) {
      await recordWebhookOutcome(prisma, "steadfast", "invalid_payload");
      return NextResponse.json(
         { error: "Invalid webhook payload." },
         { status: 400 },
      );
   }
   let result;
   try {
      result = await processSteadfastWebhook(payload);
   } catch {
      // Dead-letter visibility; recovery is refresh/reconcile,
      // never payload replay. No payload/token is stored.
      await recordWebhookOutcome(prisma, "steadfast", "processing_failed", payload.consignmentId);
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
