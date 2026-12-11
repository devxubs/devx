import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import {
   deletePickupLocation,
   updatePickupLocation,
} from "@src/lib/courier/pickupLocations";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Batch 3: admin-only pickup-location update / soft-delete.
// Shipments keep their snapshot; the FK nulls on delete.
function mapError(err: unknown) {
   const { status, body } = courierErrorToHttp(err);
   const code = (err as { code?: string })?.code || "";
   return NextResponse.json(body, {
      status: code.includes("NOT_FOUND") ? 404 : code.includes("NAME_TAKEN") ? 409 : code.startsWith("COURIER_PICKUP") ? 400 : status,
   });
}

export async function PATCH(
   request: NextRequest,
   { params }: { params: Promise<{ id: string }> },
) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const actor = auditActorFromContext(gate);
   const limited = courierRateLimit(request, "pickup-locations", actor.id, 30);
   if (limited) return limited;
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object" || Array.isArray(body))
      return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   try {
      const { id } = await params;
      const pickupLocation = await updatePickupLocation(id, body, actor);
      return NextResponse.json({ pickupLocation });
   } catch (err) {
      return mapError(err);
   }
}

export async function DELETE(
   request: NextRequest,
   { params }: { params: Promise<{ id: string }> },
) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const actor = auditActorFromContext(gate);
   const limited = courierRateLimit(request, "pickup-locations", actor.id, 30);
   if (limited) return limited;
   try {
      const { id } = await params;
      const pickupLocation = await deletePickupLocation(id, actor);
      return NextResponse.json({ pickupLocation });
   } catch (err) {
      return mapError(err);
   }
}
