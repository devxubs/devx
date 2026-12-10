import { NextRequest, NextResponse } from "next/server";
import { getClientIp, hitRateLimit } from "@src/lib/rateLimit";
import {
   parseRedxWebhook,
   processRedxWebhook,
   verifyRedxWebhookToken,
} from "@src/lib/courier/webhook";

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
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
   }
   let body: unknown;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
   }
   const payload = parseRedxWebhook(body);
   if (!payload) {
      return NextResponse.json(
         { error: "Invalid webhook payload." },
         { status: 400 },
      );
   }
   const result = await processRedxWebhook(payload);
   if (result.outcome === "unknown_shipment") {
      return NextResponse.json(
         { error: "Unknown shipment." },
         { status: 404 },
      );
   }
   return NextResponse.json({ ok: true, outcome: result.outcome });
}
