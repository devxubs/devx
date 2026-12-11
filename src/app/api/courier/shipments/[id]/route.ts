import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { prisma } from "@src/lib/prisma";
import {
   bookExchangeShipment,
   cancelShipment,
   confirmManualCancellation,
   confirmManualReturn,
   reconcileAmbiguousShipment,
   refreshShipment,
   reconcileAmbiguousReturn,
   requestSteadfastReturn,
   resolveShipmentException,
   retryShipment,
   serializeShipment,
} from "@src/lib/courier/booking";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";
import { enrichShipment } from "@src/lib/courier/shipmentView";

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
   let template: any = null;
   try {
      template = await prisma.courierProvider.findFirst({
         where: { adapterId: shipment.provider },
         select: { trackingEnabled: true, trackingUrlTemplate: true },
      });
   } catch { /* template is optional */ }
   return NextResponse.json({
      shipment: serializeShipment(enrichShipment(shipment, template)),
   });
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
         case "manual-cancel-confirm":
            shipment = await confirmManualCancellation(
               id,
               typeof body.reason === "string" ? body.reason : null,
               actor,
            );
            break;
         case "exception-resolve":
            shipment = await resolveShipmentException(
               id,
               typeof body.note === "string" ? body.note : null,
               actor,
            );
            break;
         case "manual-return-confirm": {
            const outcome = body.outcome === "received" ? "received" as const
               : body.outcome === "requested" ? "requested" as const : null;
            if (!outcome) return NextResponse.json({ error: "outcome must be requested or received." }, { status: 400 });
            shipment = await confirmManualReturn(id, outcome, typeof body.reason === "string" ? body.reason : null, actor);
            break;
         }
         case "exchange-book":
            shipment = await bookExchangeShipment(id, {
               exchangeKey: String(body.exchangeKey || ""),
               provider: body.provider || undefined,
               actor,
               actorIsAdmin: gate.isAdmin === true,
               adminConfirmedRebook: body.adminConfirmedRebook === true,
               weightKg: body.weightKg ?? null,
               note: typeof body.note === "string" ? body.note : null,
               recipientCityId: body.recipientCityId ?? null,
               recipientZoneId: body.recipientZoneId ?? null,
               recipientAreaId: body.recipientAreaId ?? null,
               recipientCity: body.recipientCity ?? null,
               recipientThana: body.recipientThana ?? null,
               recipientArea: body.recipientArea ?? null,
               recipientZip: body.recipientZip ?? null,
               packageCode: body.packageCode ?? null,
               pickupLocationId: typeof body.pickupLocationId === "string" ? body.pickupLocationId : null,
            });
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
                     "action must be refresh, retry, reconcile, cancel, manual-cancel-confirm, return-request, return-reconcile, manual-return-confirm, exchange-book, or exception-resolve.",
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
             code === "COURIER_EXCEPTION_NOT_ELIGIBLE" ||
             code === "COURIER_RETURN_NOT_AMBIGUOUS" ||
             code === "COURIER_EXCHANGE_NOT_ELIGIBLE"
           ? 409
           : code.includes("REASON_REQUIRED") ||
               code.includes("CONSIGNMENT_ID_REQUIRED") ||
               code.includes("RETURN_UNSUPPORTED") ||
               code.includes("CANCEL_UNSUPPORTED") ||
               code.includes("CANCEL_REASON_REQUIRED") ||
               code.includes("CANCEL_API_REQUIRED") ||
               code.includes("EXCEPTION_NOTE_REQUIRED") ||
               code.includes("RETURN_API_REQUIRED")
             ? 400
             : code === "COURIER_BOOKING_DISABLED"
               ? 403
               : status;
      return NextResponse.json(errorBody, { status: mappedStatus });
   }
}
