import { createHash, randomUUID, timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import {
   acquireReconcileLock,
   reconcileActiveShipments,
   releaseReconcileLock,
} from "@src/lib/courier/booking";
import { loadAutomationConfig } from "@src/lib/courier/automation";
import { auditActorFromContext } from "@src/lib/audit";
import { courierRateLimit } from "@src/lib/courier/rateLimit";
import { runAutoRetries } from "@src/lib/courier/autoRetry";
import { logAuditStandalone } from "@src/lib/audit";

// Scheduled shipment reconciliation (Phase C3). Invoke every
// 15–30 minutes from external cron with
// Authorization: Bearer <CRON_SECRET>, or manually as Admin.
// Overlap guard is database-backed (atomic CAS on the
// StoreSetting singleton, 10-minute expiry) and therefore safe
// across multiple server instances sharing one database; the
// in-process flag is only a fast path. The settings route
// preserves the stored lock across generic saves. State
// application is idempotent.

let running = false;

function cronAuthorized(request: NextRequest): boolean {
   const expected = process.env.CRON_SECRET?.trim();
   if (!expected) return false;
   const header = request.headers.get("authorization") || "";
   const match = header.match(/^Bearer\s+(.+)$/i);
   if (!match) return false;
   const provided = createHash("sha256").update(match[1].trim()).digest();
   const wanted = createHash("sha256").update(expected).digest();
   return timingSafeEqual(provided, wanted);
}

export async function POST(request: NextRequest) {
   let actorId = "cron";
   if (!cronAuthorized(request)) {
      const gate = await requireAdmin(request);
      if (gate instanceof NextResponse) return gate;
      actorId = auditActorFromContext(gate).id ?? "admin";
   }
   const limited = courierRateLimit(request, "reconcile", actorId, 10);
   if (limited) return limited;
   if (running) {
      return NextResponse.json(
         { ok: true, skipped: "already running" },
         { status: 200 },
      );
   }
   running = true;
   let lockOwner: string | null = null;
   try {
      lockOwner = await acquireReconcileLock(undefined, randomUUID());
      if (!lockOwner) {
         return NextResponse.json(
            { ok: true, skipped: "already running (another instance)" },
            { status: 200 },
         );
      }
      const automation = await loadAutomationConfig().catch(() => null);
      const result = await reconcileActiveShipments(
         automation?.trackingSyncEnabled
            ? { syncIntervalMinutes: automation.syncIntervalMinutes }
            : {},
      );
      // Phase 6: auto-retry rides the same owner-operated cron,
      // only when an admin enabled it (default OFF). Ambiguous
      // bookings are never auto-retried.
      const autoRetry = automation?.autoRetryEnabled
         ? await runAutoRetries(automation).catch(() => null)
         : null;
      // Last-run evidence for sync health (best-effort; counts
      // only, no shipment/customer data). Distinguishes a real
      // cron invocation from a manual admin run.
      await logAuditStandalone({
         actor: { id: null, label: actorId === "cron" ? "Scheduled reconciliation" : "Admin reconciliation" },
         action: "UPDATE",
         entityType: "SETTING",
         entityId: "courier-reconcile",
         summary: `Courier reconcile run (${actorId === "cron" ? "cron" : "admin"}): checked ${result.checked}, updated ${result.updated}, failed ${result.failed}`,
         changes: {
            operation: "reconcile_run",
            source: actorId === "cron" ? "cron" : "admin",
            checked: result.checked, updated: result.updated,
            failed: result.failed, skipped: result.skipped,
         },
      }).catch(() => {});
      return NextResponse.json({ ok: true, ...result, autoRetry });
   } finally {
      if (lockOwner) {
         await releaseReconcileLock(lockOwner).catch(() => {});
      }
      running = false;
   }
}
