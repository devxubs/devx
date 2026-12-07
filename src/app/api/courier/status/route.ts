import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@src/lib/auth";
import { getProviderStatus } from "@src/lib/courier/config";
import { getAllProviderHealth } from "@src/lib/courier/credentials";

// Courier provider configuration status (Phase 4, D4; Phase 2:
// effective source).
//
// Read-only and non-secret: returns per-provider booleans, the
// NAMES of any missing credential keys, and the effective
// configuration SOURCE ("database" | "environment" | "none") —
// secret VALUES are never read into this response. Only the
// effective axis is exposed here; the database stored-health
// detail stays on the administrator-only credentials API.
//
// Access: administrators, OR users holding the settings-update
// permission (the same users who can open Settings → Courier).
// Credential MANAGEMENT (writes, connection tests) remains
// administrator-only and lives on separate routes.

const SETTINGS_UPDATE_CANDIDATES = [
   "settings",
   "setting",
   "setting_update_setting",
   "setting_update",
];

export async function GET(request: NextRequest) {
   const adminGate = await requireAdmin(request);
   if (!(adminGate instanceof NextResponse)) {
      return statusResponse();
   }
   const settingsGate = await requirePermission(
      request,
      SETTINGS_UPDATE_CANDIDATES,
   );
   if (settingsGate instanceof NextResponse) {
      // Neither an administrator nor a settings-permitted user:
      // surface the original admin denial (401/403).
      return adminGate;
   }
   return statusResponse();
}

async function statusResponse() {
   const health = await getAllProviderHealth();
   return NextResponse.json({
      providers: health.map((entry) => ({
         provider: entry.provider,
         label: entry.label,
         configured: entry.effectiveConfigured,
         missing: entry.effectiveMissingKeys,
         required: getProviderStatus(entry.provider, {}).required,
         source: entry.effectiveSource,
      })),
      liveBookingEnabled: false,
      note: "Live courier booking stays disabled until merchant credentials are set and the provider contracts are verified (Phase 4, D4/D5).",
   });
}
