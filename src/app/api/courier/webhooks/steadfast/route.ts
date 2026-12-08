import { NextRequest, NextResponse } from "next/server";
import { getClientIp, hitRateLimit } from "@src/lib/rateLimit";
import {
   parseSteadfastWebhook,
   processSteadfastWebhook,
   verifyWebhookToken,
} from "@src/lib/courier/webhook";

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
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
   }
   let body: unknown;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
   }
   const payload = parseSteadfastWebhook(body);
   if (!payload) {
      return NextResponse.json(
         { error: "Invalid webhook payload." },
         { status: 400 },
      );
   }
   const result = await processSteadfastWebhook(payload);
   if (result.outcome === "unknown_shipment") {
      return NextResponse.json(
         { error: "Unknown shipment." },
         { status: 404 },
      );
   }
   return NextResponse.json({ ok: true, outcome: result.outcome });
}
