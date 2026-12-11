import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "@src/lib/courier/config";
import { bulkBookShipments, MAX_BULK_COURIER_ITEMS } from "@src/lib/courier/booking";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Phase 5 Batch A: bulk booking. Sequential single bookings
// via the existing service (never a provider bulk endpoint);
// pre-flight eligibility, deterministic per-order idempotency,
// individual results, partial failures reported honestly.
const ORDER_UPDATE_CANDIDATES = ["orders", "order", "order_update"];
const num = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: any) => (typeof v === "string" ? v : null);

export async function POST(request: NextRequest) {
   const gate = await requirePermission(request, ORDER_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;
   const actor = auditActorFromContext(gate);
   const limited = courierRateLimit(request, "book-bulk", actor.id, 10);
   if (limited) return limited;
   let body: any;
   try { body = await request.json(); } catch {
      return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
   }
   const provider = body?.provider as CourierProviderId;
   if (!COURIER_PROVIDER_IDS.includes(provider))
      return NextResponse.json({ error: `provider must be one of ${COURIER_PROVIDER_IDS.join(", ")}.` }, { status: 400 });
   if (!Array.isArray(body?.items) || body.items.length === 0 || body.items.length > MAX_BULK_COURIER_ITEMS)
      return NextResponse.json({ error: `items must contain 1-${MAX_BULK_COURIER_ITEMS} orders.` }, { status: 400 });
   if (typeof body.batchKey !== "string" || !body.batchKey.trim() || body.batchKey.length > 100)
      return NextResponse.json({ error: "A valid batchKey is required." }, { status: 400 });
   const items = [];
   for (const raw of body.items) {
      if (!raw || typeof raw.orderId !== "string" || !raw.orderId.trim())
         return NextResponse.json({ error: "Every item requires an orderId." }, { status: 400 });
      items.push({
         orderId: raw.orderId, weightKg: num(raw.weightKg),
         recipientCityId: num(raw.recipientCityId), recipientZoneId: num(raw.recipientZoneId),
         recipientAreaId: num(raw.recipientAreaId), recipientCity: str(raw.recipientCity),
         recipientThana: str(raw.recipientThana), recipientArea: str(raw.recipientArea),
         recipientZip: str(raw.recipientZip), packageCode: str(raw.packageCode),
         note: str(raw.note), adminConfirmedRebook: raw.adminConfirmedRebook === true,
         pickupLocationId: str(raw.pickupLocationId),
      });
   }
   try {
      const { results, summary } = await bulkBookShipments({
         provider, batchKey: body.batchKey, items, actor, actorIsAdmin: gate.isAdmin === true,
      });
      return NextResponse.json({ results, summary });
   } catch (err) {
      const { status, body: errorBody } = courierErrorToHttp(err);
      const code = (err as any)?.code;
      return NextResponse.json(errorBody, { status: code === "COURIER_BOOKING_DISABLED" || code === "COURIER_MODULE_DISABLED" ? 403 : status });
   }
}
