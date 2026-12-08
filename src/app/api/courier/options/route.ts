import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { getConfiguredApiProviders } from "@src/lib/courier/credentials";
import { LIVE_BOOKING_ENABLED } from "@src/lib/courier/config";
import {
   MANUAL_COURIER_NAMES,
   resolveDefaultCourierName,
   resolveDefaultCourierStatus,
} from "@src/lib/courierSubmission";

// Minimal courier selection options (Phase B).
//
// For staff who assign couriers to orders. The status endpoint
// stays admin/settings-only because it carries missing key
// names and credential source; this endpoint returns ONLY what
// the assignment dialog needs:
//   - configured API providers (id + label) — tier 1
//     "configured" from the Phase 2 resolver; never bookable,
//     never verified, no source, no health detail;
//   - the shared manual courier names;
//   - the Default Courier name/status for pre-selection;
//   - the live-booking flag for the dialog caption (false).
// No credential values, key names, encryption details, stored
// health, ciphertext, or tokens ever leave through here.
//
// Access: administrators, OR users holding the order-update
// permission (the same gate as the bulk courier action).
// Credential management stays administrator-only elsewhere.

const ORDER_UPDATE_CANDIDATES = ["orders", "order", "order_update"];

export async function GET(request: NextRequest) {
   const adminGate = await requireAdmin(request);
   if (adminGate instanceof NextResponse) {
      const orderGate = await requirePermission(
         request,
         ORDER_UPDATE_CANDIDATES,
      );
      if (orderGate instanceof NextResponse) {
         // Neither an administrator nor order staff: surface the
         // original admin denial (401/403).
         return adminGate;
      }
   }

   // Availability failure must never block manual assignment:
   // degrade to no API providers rather than erroring the dialog.
   let apiProviders: { provider: string; label: string }[] = [];
   try {
      apiProviders = await getConfiguredApiProviders();
   } catch {
      apiProviders = [];
   }

   let defaultCourierName: string | null = null;
   let defaultCourierStatus: string | null = null;
   try {
      const settings = await prisma.storeSetting.findUnique({
         where: { id: "default" },
         select: { customConfig: true },
      });
      defaultCourierName = resolveDefaultCourierName(settings?.customConfig);
      defaultCourierStatus = resolveDefaultCourierStatus(
         settings?.customConfig,
      );
   } catch {
      // Defaults are a convenience; absence is not an error.
      defaultCourierName = null;
      defaultCourierStatus = null;
   }

   return NextResponse.json({
      apiProviders,
      manualCouriers: [...MANUAL_COURIER_NAMES],
      defaultCourierName,
      defaultCourierStatus,
      liveBookingEnabled: LIVE_BOOKING_ENABLED,
   });
}
