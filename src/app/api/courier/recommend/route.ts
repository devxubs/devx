import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { loadAutomationConfig, recommendForOrder } from "@src/lib/courier/automation";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Smart recommendation (Phase 6): read-only advice, never books.
export async function POST(request: NextRequest) {
   const gate = await requirePermission(request, ["orders", "order", "order_update"]);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(request, "recommend", auditActorFromContext(gate).id, 30);
   if (limited) return limited;
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object" || Array.isArray(body))
      return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   const config = await loadAutomationConfig();
   if (!config.recommendationEnabled) {
      return NextResponse.json(
         { error: "Courier recommendation is disabled.", code: "COURIER_RECOMMENDATION_DISABLED" },
         { status: 403 },
      );
   }
   const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
   const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : null);
   const result = await recommendForOrder({
      destination: str(body.destination) ?? undefined,
      weightKg: num(body.weightKg), codAmount: num(body.codAmount),
      recipientCityId: num(body.recipientCityId), recipientZoneId: num(body.recipientZoneId),
      recipientArea: str(body.recipientArea), recipientCity: str(body.recipientCity),
      recipientAreaId: num(body.recipientAreaId),
      pickupLocationId: typeof body.pickupLocationId === "string" ? body.pickupLocationId : null,
      recipientThana: str(body.recipientThana), recipientZip: str(body.recipientZip),
   }, auditActorFromContext(gate));
   return NextResponse.json(result);
}
