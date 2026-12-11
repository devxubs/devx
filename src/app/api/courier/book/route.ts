import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "@src/lib/courier/config";
import { bookShipment, serializeShipment } from "@src/lib/courier/booking";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Courier live booking (Phase C1).
//
// Explicit booking only — selecting a courier name never books.
// Gate: order_update permission (same as bulk courier
// assignment). The service additionally enforces configured
// credentials + global switch + provider switch (admin-only
// settings, default OFF), eligibility validation, and
// idempotency. Delivered-order rebooking requires the caller to
// be an admin AND send adminConfirmedRebook: true.

const ORDER_UPDATE_CANDIDATES = ["orders", "order", "order_update"];


export async function POST(request: NextRequest) {
   const gate = await requirePermission(request, ORDER_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(
      request,
      "book",
      auditActorFromContext(gate).id,
      30,
   );
   if (limited) return limited;

   let body: any;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json(
         { error: "Request body must be JSON." },
         { status: 400 },
      );
   }
   if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
         { error: "Request body must be an object." },
         { status: 400 },
      );
   }
   const provider = body.provider as CourierProviderId;
   if (!COURIER_PROVIDER_IDS.includes(provider)) {
      return NextResponse.json(
         {
            error: `provider must be one of ${COURIER_PROVIDER_IDS.join(", ")}.`,
         },
         { status: 400 },
      );
   }
   if (typeof body.orderId !== "string" || !body.orderId.trim()) {
      return NextResponse.json(
         { error: "orderId is required." },
         { status: 400 },
      );
   }
   if (
      typeof body.idempotencyKey !== "string" ||
      !body.idempotencyKey.trim() ||
      body.idempotencyKey.length > 191
   ) {
      return NextResponse.json(
         { error: "A valid idempotencyKey is required." },
         { status: 400 },
      );
   }

   try {
      const shipment = await bookShipment({
         orderId: body.orderId,
         provider,
         idempotencyKey: body.idempotencyKey,
         weightKg:
            typeof body.weightKg === "number" ? body.weightKg : null,
         recipientCityId:
            typeof body.recipientCityId === "number"
               ? body.recipientCityId
               : null,
         recipientZoneId:
            typeof body.recipientZoneId === "number"
               ? body.recipientZoneId
               : null,
         recipientAreaId:
            typeof body.recipientAreaId === "number"
               ? body.recipientAreaId
               : null,
         recipientCity:
            typeof body.recipientCity === "string" ? body.recipientCity : null,
         recipientThana:
            typeof body.recipientThana === "string" ? body.recipientThana : null,
         recipientArea:
            typeof body.recipientArea === "string" ? body.recipientArea : null,
         recipientZip:
            typeof body.recipientZip === "string" ? body.recipientZip : null,
         packageCode:
            typeof body.packageCode === "string" ? body.packageCode : null,
         pickupLocationId:
            typeof body.pickupLocationId === "string" ? body.pickupLocationId : null,
         note: typeof body.note === "string" ? body.note : null,
         adminConfirmedRebook: body.adminConfirmedRebook === true,
         actor: auditActorFromContext(gate),
         actorIsAdmin: gate.isAdmin === true,
      });
      return NextResponse.json({ shipment: serializeShipment(shipment) });
   } catch (err) {
      const { status, body: errorBody } = courierErrorToHttp(err);
      const code = (err as { code?: string })?.code;
      const mappedStatus =
         code === "COURIER_BOOKING_DISABLED"
            ? 403
            : code === "COURIER_ALREADY_ACTIVE" ||
                code === "COURIER_DELIVERED_REBOOK_CONFIRMATION_REQUIRED" ||
                code === "COURIER_IDEMPOTENCY_KEY_MISMATCH" ||
                code === "COURIER_STATE_CONFLICT"
              ? 409
              : code?.startsWith("COURIER_ORDER") ||
                  code?.startsWith("COURIER_WEIGHT") ||
                  code?.startsWith("COURIER_ADDRESS") ||
                  code?.startsWith("COURIER_NAME") ||
                  code?.startsWith("COURIER_LOCATION") ||
                  code?.startsWith("COURIER_IDEMPOTENCY")
                ? 400
                : status;
      return NextResponse.json(errorBody, { status: mappedStatus });
   }
}
