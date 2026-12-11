import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { lookupCourierAreas, parseAreaLookupParams } from "@src/lib/courier/areaLookup";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Courier area lookup (Pathao city/zone/area picker; other
// area-capable adapters share the route). Staff gate matches
// booking (order_update). Capability + active-row + configured
// gating lives in areaLookup.ts; no fake locations, lookup
// never books.
export async function GET(request: NextRequest) {
   const gate = await requirePermission(request, ["orders", "order", "order_update"]);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(request, "area-lookup", auditActorFromContext(gate).id, 60);
   if (limited) return limited;
   const params = request.nextUrl.searchParams;
   try {
      const parsed = parseAreaLookupParams({
         provider: params.get("provider"),
         level: params.get("level"),
         parentId: params.get("parentId"),
      });
      const result = await lookupCourierAreas(parsed);
      return NextResponse.json(result);
   } catch (err) {
      const { status, body } = courierErrorToHttp(err);
      const code = (err as { code?: string })?.code || "";
      const mapped =
         code === "COURIER_PROVIDER_NOT_ACTIVE" || code === "COURIER_NOT_CONFIGURED"
            ? 409
            : code.startsWith("COURIER_AREA") || code === "COURIER_UNKNOWN_PROVIDER"
              ? 400
              : status;
      return NextResponse.json({ ...body, code: code || body.code }, { status: mapped });
   }
}
