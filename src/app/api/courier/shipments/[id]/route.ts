import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { prisma } from "@src/lib/prisma";
import {
   cancelShipment,
   reconcileAmbiguousShipment,
   refreshShipment,
   reconcileAmbiguousReturn,
   requestSteadfastReturn,
   retryShipment,
   serializeShipment,
} from "@src/lib/courier/booking";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Shipment actions (Phase C1): refresh / retry / reconcile /
// return-request. Gate: order_update for every action, including
// Pathao ambiguous-booking clearance (approved decision).
// Return requests never mark a shipment Cancelled — only
// provider-confirmed outcomes move shipmentState.

const ORDER_UPDATE_CANDIDATES = ["orders", "order", "order_update"];

export async function GET(
   request: NextRequest,
   { params }: { params: Promise<{ id: string }> },
) {
   const gate = await requirePermission(request, ORDER_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;
   const { id } = await params;
   const shipment = await prisma.courierShipment.findUnique({
      where: { id },
      include: { events: { orderBy: { createdAt: "asc" } } },
   });
   if (!shipment) {
      return NextResponse.json(
         { error: "Shipment not found." },
         { status: 404 },
      );
   }
   return NextResponse.json({ shipment: serializeShipment(shipment) });
}

export async function POST(
   request: NextRequest,
   { params }: { params: Promise<{ id: string }> },
) {
   const gate = await requirePermission(request, ORDER_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;
   const { id } = await params;

   let body: any;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json(
         { error: "Request body must be JSON." },
         { status: 400 },
      );
   }
   const action = body?.action;
   const actor = auditActorFromContext(gate);
   const limited = courierRateLimit(request, "shipment-action", actor.id, 60);
   if (limited) return limited;

   try {
      let shipment: any;
      switch (action) {
         case "refresh":
            shipment = await refreshShipment(id, actor);
            break;
         case "retry":
            shipment = await retryShipment(id, actor);
            break;
         case "reconcile": {
            const resolution =
               body.resolution === "panel_confirmed_exists"
                  ? {
                       kind: "panel_confirmed_exists" as const,
                       consignmentId: String(body.consignmentId || ""),
                    }
                  : body.resolution === "panel_confirmed_missing"
                    ? { kind: "panel_confirmed_missing" as const }
                    : { kind: "auto" as const };
            shipment = await reconcileAmbiguousShipment(id, actor, resolution);
            break;
         }
         case "return-reconcile": {
            const resolution =
               body.resolution === "panel_confirmed_exists"
                  ? "panel_confirmed_exists" as const
                  : body.resolution === "panel_confirmed_missing"
                    ? "panel_confirmed_missing" as const
                    : null;
            if (!resolution) {
               return NextResponse.json(
                  { error: "resolution must be panel_confirmed_exists or panel_confirmed_missing." },
                  { status: 400 },
               );
            }
            shipment = await reconcileAmbiguousReturn(id, resolution, actor);
            break;
         }
         case "cancel":
            shipment = await cancelShipment(
               id,
               typeof body.reason === "string" ? body.reason : null,
               actor,
            );
            break;
         case "return-request":
            shipment = await requestSteadfastReturn(
               id,
               String(body.reason || ""),
               actor,
            );
            break;
         default:
            return NextResponse.json(
               {
                  error:
                     "action must be refresh, retry, reconcile, cancel, return-request, or return-reconcile.",
               },
               { status: 400 },
            );
      }
      return NextResponse.json({ shipment: serializeShipment(shipment) });
   } catch (err) {
      const { status, body: errorBody } = courierErrorToHttp(err);
      const code = (err as { code?: string })?.code || "";
      const mappedStatus = code.endsWith("_NOT_FOUND")
         ? 404
         : code.includes("NOT_ELIGIBLE") ||
             code.includes("MANUAL_REQUIRED") ||
             code.includes("ADOPT_REQUIRED") ||
             code.includes("CONFIRM_REQUIRED") ||
             code === "COURIER_STATE_CONFLICT" ||
             code === "COURIER_CONSIGNMENT_CONFLICT" ||
             code === "COURIER_RETURN_ALREADY_REQUESTED" ||
             code === "COURIER_RETURN_AMBIGUOUS" ||
             code === "COURIER_RETURN_NOT_AMBIGUOUS"
           ? 409
           : code.includes("REASON_REQUIRED") ||
               code.includes("CONSIGNMENT_ID_REQUIRED") ||
               code.includes("RETURN_UNSUPPORTED") ||
               code.includes("CANCEL_UNSUPPORTED")
             ? 400
             : code === "COURIER_BOOKING_DISABLED"
               ? 403
               : status;
      return NextResponse.json(errorBody, { status: mappedStatus });
   }
}
