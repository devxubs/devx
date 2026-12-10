/**
 * Failed-booking auto-retry (Phase 6) — default OFF.
 * Only FAILED shipments with a recorded retryable failure class
 * (network/timeout/429/5xx definite rejection, or an ambiguous
 * outcome reconciled as not-created) are eligible. Ambiguous
 * BOOKING rows are NEVER auto-retried. Manual/auto races are
 * settled by retryShipment's CAS claim.
 */
import { prisma } from "@src/lib/prisma";
import { logAudit, type AuditActor } from "@src/lib/audit";
import { retryShipment, type BookingDeps } from "./booking";
import type { CourierAutomationConfig } from "./automationConfig";

export function isRetryableFailureDetail(detail: any): boolean {
   if (!detail || typeof detail !== "object") return false;
   if (detail.kind === "network" || detail.kind === "timeout") return true;
   if (typeof detail.status === "number" && (detail.status === 429 || detail.status >= 500)) return true;
   return false;
}

export function autoRetryBackoffMs(config: CourierAutomationConfig, autoAttempts: number): number {
   const base = config.autoRetryBaseBackoffMinutes * 60_000;
   const cooldown = config.autoRetryCooldownMinutes * 60_000;
   return Math.max(cooldown, Math.min(base * 2 ** autoAttempts, 24 * 3600_000));
}

export interface AutoRetryEligibility {
   eligible: boolean;
   reason: string;
   nextRetryAt: Date | null;
}

export function autoRetryEligibility(
   shipment: any,
   events: any[],
   config: CourierAutomationConfig,
   now = new Date(),
): AutoRetryEligibility {
   if (!config.autoRetryEnabled) return { eligible: false, reason: "Auto-retry is disabled.", nextRetryAt: null };
   if (shipment.bookingState === "BOOKING")
      return { eligible: false, reason: "Ambiguous outcome locked until reconciled.", nextRetryAt: null };
   if (shipment.bookingState !== "FAILED")
      return { eligible: false, reason: "Only FAILED bookings can auto-retry.", nextRetryAt: null };
   const autoAttempts = events.filter((e) => e.type === "AUTO_RETRY_ATTEMPTED").length;
   if (autoAttempts >= config.autoRetryMaxAttempts)
      return { eligible: false, reason: "Maximum auto-retry attempts reached.", nextRetryAt: null };
   const sorted = [...events].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
   const lastFailure = [...sorted].reverse().find((e) =>
      ["BOOKING_FAILED", "RECONCILED_NOT_CREATED", "AUTO_RETRY_FAILED"].includes(e.type));
   const reconciledMissing = lastFailure?.type === "RECONCILED_NOT_CREATED";
   if (!reconciledMissing && !isRetryableFailureDetail(lastFailure?.detail))
      return { eligible: false, reason: "Failure class is permanent or unclassified; staff review required.", nextRetryAt: null };
   const anchor = new Date(lastFailure?.createdAt ?? shipment.updatedAt ?? shipment.createdAt).getTime();
   const nextRetryAt = new Date(anchor + autoRetryBackoffMs(config, autoAttempts));
   if (now < nextRetryAt) return { eligible: false, reason: "Retry cooldown/backoff not elapsed.", nextRetryAt };
   return { eligible: true, reason: "Retryable FAILED booking; cooldown elapsed.", nextRetryAt };
}

export async function runAutoRetries(
   config: CourierAutomationConfig,
   actor: AuditActor = { id: null, label: "Courier automation" },
   deps: BookingDeps & { batchSize?: number; now?: Date } = {},
): Promise<{ checked: number; attempted: number; succeeded: number; failed: number; skipped: number; scanned: number; scanTruncated: boolean }> {
   const db = deps.db ?? prisma;
   const result = { checked: 0, attempted: 0, succeeded: 0, failed: 0, skipped: 0, scanned: 0, scanTruncated: false };
   if (!config.autoRetryEnabled) return result;
   const batch = Math.min(Math.max(deps.batchSize ?? 20, 1), 50);
   // Anti-starvation: scan past ineligible FAILED rows (bounded)
   // until `batch` attempts are made, instead of letting the
   // oldest ineligible rows block eligible retries every run.
   const scanLimit = Math.min(batch * 10, 250);
   const failed = await db.courierShipment.findMany({
      where: { bookingState: "FAILED" },
      orderBy: { updatedAt: "asc" },
      take: scanLimit,
   });
   result.scanned = failed.length;
   result.scanTruncated = failed.length >= scanLimit;
   for (const shipment of failed) {
      if (result.attempted >= batch) break;
      result.checked++;
      const events = await db.courierShipmentEvent.findMany({
         where: { shipmentId: shipment.id },
         orderBy: { createdAt: "asc" },
      }).catch(() => []);
      const elig = autoRetryEligibility(shipment, events, config, deps.now ?? new Date());
      if (!elig.eligible) { result.skipped++; continue; }
      result.attempted++;
      try {
         await db.courierShipmentEvent.create({
            data: { shipmentId: shipment.id, type: "AUTO_RETRY_ATTEMPTED", detail: { reason: elig.reason } },
         });
         const row = await retryShipment(shipment.id, actor, deps);
         const ok = row.bookingState === "BOOKED";
         await db.courierShipmentEvent.create({
            data: {
               shipmentId: shipment.id,
               type: ok ? "AUTO_RETRY_SUCCEEDED" : "AUTO_RETRY_FAILED",
               detail: { bookingState: row.bookingState },
            },
         }).catch(() => {});
         if (ok) result.succeeded++; else result.failed++;
      } catch (err: any) {
         // CAS conflict = manual retry won the race; not a failure
         // of the shipment, and never a duplicate booking.
         result.failed++;
         await db.courierShipmentEvent.create({
            data: {
               shipmentId: shipment.id, type: "AUTO_RETRY_FAILED",
               detail: { code: err?.code ?? null, error: String(err?.message ?? "Auto-retry failed.").slice(0, 200) },
            },
         }).catch(() => {});
      }
      try {
         await logAudit(db, {
            actor, action: "UPDATE", entityType: "COURIER_SHIPMENT",
            entityId: shipment.id, entityCustomId: shipment.merchantRef,
            summary: `Automatic retry attempted for ${shipment.merchantRef}`,
            changes: { provider: shipment.provider, operation: "auto_retry" },
         });
      } catch { /* audit best-effort outside tx */ }
   }
   return result;
}
