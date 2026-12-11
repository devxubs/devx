import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { getConfiguredApiProviders } from "@src/lib/courier/credentials";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { getCourierProvider } from "@src/lib/courier/index";
import { importRedxPickupStores } from "@src/lib/courier/pickupLocations";
import { hasActiveApiProvider } from "@src/lib/courier/providers";
import { courierRateLimit } from "@src/lib/courier/rateLimit";
import { prisma } from "@src/lib/prisma";

// REDX pickup-store import — ADMIN ONLY, explicit confirm.
// GET lists provider stores (creates nothing). POST re-fetches
// the provider list server-side and imports only the selected
// store IDs when confirm:true; existing imports are skipped.
async function fetchStores() {
   const [active, configured] = await Promise.all([
      hasActiveApiProvider(prisma, "redx"),
      getConfiguredApiProviders(),
   ]);
   if (!active || !configured.some((p) => p.provider === "redx")) {
      return {
         error: NextResponse.json(
            { error: "REDX must be an active, configured API courier before its pickup stores can be imported.", code: "COURIER_NOT_CONFIGURED" },
            { status: 409 },
         ),
      };
   }
   const client: any = await getCourierProvider("redx");
   const stores = await client.listPickupStores();
   return { stores };
}

export async function GET(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(request, "redx-store-import", auditActorFromContext(gate).id, 20);
   if (limited) return limited;
   try {
      const { stores, error } = await fetchStores();
      if (error) return error;
      return NextResponse.json({ stores, note: "Listing creates nothing. Import requires selecting stores and confirming." });
   } catch (err) {
      const { status, body } = courierErrorToHttp(err);
      return NextResponse.json(body, { status });
   }
}

export async function POST(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const actor = auditActorFromContext(gate);
   const limited = courierRateLimit(request, "redx-store-import", actor.id, 20);
   if (limited) return limited;
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object" || Array.isArray(body))
      return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   try {
      const { stores, error } = await fetchStores();
      if (error) return error;
      const result = await importRedxPickupStores(
         {
            stores,
            selectedStoreIds: Array.isArray(body.storeIds) ? body.storeIds : [],
            confirm: body.confirm === true,
         },
         actor,
      );
      return NextResponse.json(result);
   } catch (err) {
      const { status, body: errorBody } = courierErrorToHttp(err);
      const code = (err as { code?: string })?.code || "";
      return NextResponse.json(errorBody, {
         status: code.startsWith("COURIER_PICKUP") ? 400 : status,
      });
   }
}
