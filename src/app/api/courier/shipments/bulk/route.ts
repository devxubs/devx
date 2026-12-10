import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { bulkCancelShipments, bulkRetryShipments, MAX_BULK_COURIER_ITEMS } from "@src/lib/courier/booking";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Phase 5 Batch A: bulk retry / cancellation. Individual
// results; unsupported cancellation returns manual_required
// guidance, never a fabricated success.
const ORDER_UPDATE_CANDIDATES = ["orders", "order", "order_update"];

export async function POST(request: NextRequest) {
   const gate = await requirePermission(request, ORDER_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;
   const actor = auditActorFromContext(gate);
   const limited = courierRateLimit(request, "shipment-bulk", actor.id, 20);
   if (limited) return limited;
   let body: any;
   try { body = await request.json(); } catch {
      return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
   }
   if (!["retry", "cancel"].includes(body?.action))
      return NextResponse.json({ error: "action must be retry or cancel." }, { status: 400 });
   if (!Array.isArray(body.shipmentIds) || body.shipmentIds.length === 0 || body.shipmentIds.length > MAX_BULK_COURIER_ITEMS ||
       body.shipmentIds.some((id: any) => typeof id !== "string" || !id.trim()))
      return NextResponse.json({ error: `shipmentIds must contain 1-${MAX_BULK_COURIER_ITEMS} shipment IDs.` }, { status: 400 });
   try {
      const out = body.action === "retry"
         ? await bulkRetryShipments(body.shipmentIds, actor)
         : await bulkCancelShipments(body.shipmentIds, {
              reason: typeof body.reason === "string" ? body.reason : null,
              manualConfirmed: body.manualConfirmed === true,
           }, actor);
      return NextResponse.json(out);
   } catch (err) {
      const { status, body: errorBody } = courierErrorToHttp(err);
      return NextResponse.json(errorBody, { status });
   }
}
