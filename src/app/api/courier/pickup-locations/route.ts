import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import {
   createPickupLocation,
   listPickupLocations,
} from "@src/lib/courier/pickupLocations";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Batch 3 pickup locations: staff read (booking selector),
// admin-only mutations. Provider IDs are non-secret identifiers;
// no credentials are stored or returned here.
export async function GET(request: NextRequest) {
   const gate = await requirePermission(request, ["orders", "order", "order_update", "settings"]);
   if (gate instanceof NextResponse) return gate;
   try {
      return NextResponse.json({ pickupLocations: await listPickupLocations() });
   } catch {
      return NextResponse.json(
         { error: "Pickup locations are not available yet. Run the approved database update first.", pickupLocations: [] },
         { status: 503 },
      );
   }
}

export async function POST(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const actor = auditActorFromContext(gate);
   const limited = courierRateLimit(request, "pickup-locations", actor.id, 30);
   if (limited) return limited;
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object" || Array.isArray(body))
      return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   try {
      const pickupLocation = await createPickupLocation(body, actor);
      return NextResponse.json({ pickupLocation }, { status: 201 });
   } catch (err) {
      const { status, body: errorBody } = courierErrorToHttp(err);
      const code = (err as { code?: string })?.code || "";
      return NextResponse.json(errorBody, {
         status: code.includes("NAME_TAKEN") ? 409 : code.startsWith("COURIER_PICKUP") ? 400 : status,
      });
   }
}
