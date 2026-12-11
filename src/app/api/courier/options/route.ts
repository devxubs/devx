import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { getConfiguredApiProviders } from "@src/lib/courier/credentials";
import {
   isProviderBookable,
   resolveBookingSwitches,
   type CourierProviderId,
} from "@src/lib/courier/config";
import { activeApiAdapterIds, activeManualProviderNames } from "@src/lib/courier/providers";
import { verifiedApiAdapterIds } from "@src/lib/courier/verificationState";
import {
   MANUAL_COURIER_NAMES,
   resolveCourierModuleEnabled,
   resolveDefaultCodChargePercent,
   resolveDefaultCourierName,
   resolveDefaultCourierNote,
   resolveDefaultCourierStatus,
   resolveDefaultParcelWeightKg,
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
   let verifiedIds = new Set<string>();
   try {
      // Only providers with an active API CourierProvider row are
      // offered: env-only credentials (never added) or a
      // deactivated provider are not bookable, so the UI must
      // not present them as API options either.
      const [configured, activeIds, verified] = await Promise.all([
         getConfiguredApiProviders(),
         activeApiAdapterIds(),
         verifiedApiAdapterIds(),
      ]);
      apiProviders = configured.filter((p) => activeIds.has(p.provider));
      verifiedIds = verified;
   } catch {
      apiProviders = [];
   }

   let defaultCourierName: string | null = null;
   let defaultCourierStatus: string | null = null;
   let moduleEnabled = true;
   let defaultCourierNote: string | null = null;
   let defaultCodChargePercent: number | null = null;
   let defaultParcelWeightKg: number | null = null;
   let switches = resolveBookingSwitches(null);
   try {
      const settings = await prisma.storeSetting.findUnique({
         where: { id: "default" },
         select: { customConfig: true },
      });
      defaultCourierName = resolveDefaultCourierName(settings?.customConfig);
      defaultCourierStatus = resolveDefaultCourierStatus(
         settings?.customConfig,
      );
      switches = resolveBookingSwitches(settings?.customConfig);
      moduleEnabled = resolveCourierModuleEnabled(settings?.customConfig);
      defaultCourierNote = resolveDefaultCourierNote(settings?.customConfig);
      defaultCodChargePercent = resolveDefaultCodChargePercent(settings?.customConfig);
      defaultParcelWeightKg = resolveDefaultParcelWeightKg(settings?.customConfig);
   } catch {
      // Defaults are a convenience; absence is not an error.
      defaultCourierName = null;
      defaultCourierStatus = null;
   }

   // Bookable = configured + verified (Rule 9.3) + global + provider
   // switch. Booleans only — no credential/health detail.
   const configuredIds = new Set(apiProviders.map((p) => p.provider));
   const bookableProviders = !moduleEnabled ? [] : apiProviders
      .filter((p) =>
         isProviderBookable(
            p.provider as CourierProviderId,
            configuredIds.has(p.provider),
            switches,
            verifiedIds.has(p.provider),
         ),
      )
      .map((p) => p.provider);

   // Dynamic providers: active manual couriers from the database
   // (plus generic delivery options). Falls back to the static
   // list only when the provider table is unavailable.
   const dynamicManual = await activeManualProviderNames();
   const manualCouriers = dynamicManual
      ? [...dynamicManual, "Manual/Direct", "Home Delivery", "Store Pickup", "In-House Delivery"]
      : [...MANUAL_COURIER_NAMES];

   return NextResponse.json({
      apiProviders,
      manualCouriers,
      defaultCourierName,
      defaultCourierStatus,
      liveBookingEnabled: switches.globalEnabled && moduleEnabled,
      moduleEnabled,
      defaultCourierNote,
      defaultCodChargePercent,
      defaultParcelWeightKg,
      bookableProviders,
   });
}
