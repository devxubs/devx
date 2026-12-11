import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { recommendForOrder } from "@src/lib/courier/automation";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Charge comparison (Phase 6): Pathao/REDX quotes only,
// others explicitly unavailable. Never books.
export async function POST(request: NextRequest) {
   const gate = await requirePermission(request, ["orders", "order", "order_update"]);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(request, "charge-compare", auditActorFromContext(gate).id, 30);
   if (limited) return limited;
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object" || Array.isArray(body))
      return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
   const { charges } = await recommendForOrder({
      weightKg: num(body.weightKg), codAmount: num(body.codAmount),
      recipientCityId: num(body.recipientCityId), recipientZoneId: num(body.recipientZoneId),
      recipientAreaId: num(body.recipientAreaId),
      pickupLocationId: typeof body.pickupLocationId === "string" ? body.pickupLocationId : null,
   }, auditActorFromContext(gate));
   return NextResponse.json({ charges });
}
