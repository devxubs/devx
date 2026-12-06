import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@src/lib/auth";
import { getAllProviderStatuses } from "@src/lib/courier/config";

// Courier provider configuration status (Phase 4, D4).
//
// Read-only and non-secret: returns per-provider booleans and
// the NAMES of any missing environment variables — secret
// VALUES are never read into this response (lib/courier/config
// exposes them only to server-side provider calls).
//
// Access: administrators, OR users holding the settings-update
// permission (the same users who can open Settings → Courier).
// The response contains no secrets, so settings viewers may
// read it; credential MANAGEMENT (writes, connection tests)
// remains administrator-only and lives on separate routes.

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

function statusResponse() {
   return NextResponse.json({
      providers: getAllProviderStatuses(),
      liveBookingEnabled: false,
      note: "Live courier booking stays disabled until merchant credentials are set and the provider contracts are verified (Phase 4, D4/D5).",
   });
}
