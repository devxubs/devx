/**
 * Courier sync health (Phase 5 Batch C) — pure calculations
 * over records that already exist. Health is never fabricated:
 * every timestamp/count below is derived from shipment fields,
 * shipment events, or webhook audit rows, and capabilities the
 * provider does not document are reported as unsupported —
 * Taratari Express is create-only and has NO tracking sync.
 */
import { shipmentSyncState, shipmentExceptionReasons } from "./shipmentView";

export const SYNC_PROVIDERS = [
   "steadfast", "pathao", "redx", "ecourier", "taratari",
] as const;
export type SyncProviderId = (typeof SYNC_PROVIDERS)[number];

export const SYNC_PROVIDER_LABELS: Record<SyncProviderId, string> = {
   steadfast: "Steadfast",
   pathao: "Pathao",
   redx: "REDX",
   ecourier: "eCourier",
   taratari: "Taratari Express",
};

/** Documented sync channels per provider. Webhook = provider
 * callback implemented; polling = status lookup implemented. */
export const SYNC_CHANNELS: Record<SyncProviderId, {
   tracking: boolean;
   webhook: boolean;
   polling: boolean;
}> = {
   steadfast: { tracking: true, webhook: true, polling: true },
   // Pathao webhook: panel-gated, event/auth/payload contracts
   // not verified from official documentation — unsupported
   // until the owner provides the panel documentation.
   pathao: { tracking: true, webhook: false, polling: true },
   redx: { tracking: true, webhook: true, polling: true },
   ecourier: { tracking: true, webhook: false, polling: true },
   taratari: { tracking: false, webhook: false, polling: false },
};

const SUCCESS_EVENT_TYPES = new Set(["SYNC", "WEBHOOK", "STATUS_CHANGED"]);
const TERMINAL = new Set(["Delivered", "Returned", "Cancelled"]);

export interface ProviderSyncHealth {
   provider: SyncProviderId;
   label: string;
   /** configured | not_configured | unsupported */
   syncState: "configured" | "not_configured" | "unsupported";
   trackingSupported: boolean;
   webhookSupported: boolean;
   /** null when webhook unsupported; boolean = env token set. */
   webhookConfigured: boolean | null;
   pollingSupported: boolean;
   lastSuccessfulSyncAt: string | null;
   lastFailedSyncAt: string | null;
   lastSyncFailure: string | null;
   activeShipments: number;
   pendingSync: number;
   staleShipments: number;
   neverSyncedShipments: number;
   ambiguousShipments: number;
   exceptionShipments: number;
   webhook: {
      received: number;
      duplicates: number;
      rejected: number;
      failed: number;
      lastReceivedAt: string | null;
   } | null;
}

export interface WebhookAuditEntry {
   provider: string;
   outcome: string; // rejected_auth | invalid_payload | unknown_shipment | processing_failed
   consignmentId: string | null;
   createdAt: string;
}

function maxIso(values: Array<string | Date | null | undefined>): string | null {
   let best: number | null = null;
   for (const v of values) {
      if (!v) continue;
      const t = new Date(v).getTime();
      if (Number.isFinite(t) && (best === null || t > best)) best = t;
   }
   return best === null ? null : new Date(best).toISOString();
}

export function buildSyncHealth(input: {
   shipments: any[];
   configured: Partial<Record<SyncProviderId, boolean>>;
   webhookConfigured: Partial<Record<SyncProviderId, boolean>>;
   webhookAudit?: WebhookAuditEntry[];
   now?: Date;
}): ProviderSyncHealth[] {
   const now = input.now ?? new Date();
   const audit = input.webhookAudit ?? [];
   return SYNC_PROVIDERS.map((provider) => {
      const channels = SYNC_CHANNELS[provider];
      const rows = (input.shipments || []).filter((s) => s?.provider === provider);
      const active = rows.filter(
         (s) => s.bookingState === "BOOKED" && !TERMINAL.has(s.shipmentState),
      );
      const events = rows.flatMap((s) =>
         (s.events || []).map((e: any) => ({ ...e, shipmentId: s.id })),
      );
      const successEvents = events.filter((e) => SUCCESS_EVENT_TYPES.has(e.type));
      const failedEvents = events
         .filter((e) => e.type === "SYNC_FAILED")
         .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const webhookEvents = events.filter((e) => e.type === "WEBHOOK");
      const duplicateEvents = events.filter((e) => e.type === "WEBHOOK_DUPLICATE");
      const providerAudit = audit.filter((a) => a.provider === provider);
      const stale = active.filter((s) => shipmentSyncState(s, now).state === "stale").length;
      const never = active.filter((s) => shipmentSyncState(s, now).state === "never").length;
      return {
         provider,
         label: SYNC_PROVIDER_LABELS[provider],
         syncState: !channels.tracking
            ? "unsupported"
            : input.configured[provider]
              ? "configured"
              : "not_configured",
         trackingSupported: channels.tracking,
         webhookSupported: channels.webhook,
         webhookConfigured: channels.webhook
            ? Boolean(input.webhookConfigured[provider])
            : null,
         pollingSupported: channels.polling,
         lastSuccessfulSyncAt: channels.tracking
            ? maxIso([
                 ...rows.map((s) => s.lastSyncAt),
                 ...successEvents.map((e) => e.createdAt),
              ])
            : null,
         lastFailedSyncAt: channels.tracking
            ? maxIso(failedEvents.map((e) => e.createdAt))
            : null,
         lastSyncFailure:
            typeof failedEvents[0]?.detail?.error === "string"
               ? failedEvents[0].detail.error.slice(0, 200)
               : null,
         activeShipments: active.length,
         pendingSync: channels.tracking ? stale + never : 0,
         staleShipments: channels.tracking ? stale : 0,
         neverSyncedShipments: channels.tracking ? never : 0,
         ambiguousShipments: rows.filter((s) => s.bookingState === "BOOKING").length,
         exceptionShipments: rows.filter(
            (s) => shipmentExceptionReasons(s, now).length > 0,
         ).length,
         webhook: channels.webhook
            ? {
                 received: webhookEvents.length + duplicateEvents.length,
                 duplicates: duplicateEvents.length,
                 rejected: providerAudit.filter((a) => a.outcome !== "processing_failed").length,
                 failed: providerAudit.filter((a) => a.outcome === "processing_failed").length,
                 lastReceivedAt: maxIso(webhookEvents.map((e) => e.createdAt)),
              }
            : null,
      };
   });
}

export interface LastCronRun {
   /** ISO time of the last recorded reconcile run, or null. */
   lastRunAt: string | null;
   /** cron | admin | null (unknown / never recorded). */
   source: "cron" | "admin" | null;
   /** Honest label: never recorded != never scheduled. */
   label: string;
}

/**
 * Last reconcile run from existing audit rows
 * (entityType SETTING, entityId "courier-reconcile", written by
 * the reconcile route). No row = "no run recorded" — the
 * scheduler itself cannot be verified from inside the app.
 */
export function deriveLastCronRun(
   rows: Array<{ createdAt: string | Date; changes?: any }> | null | undefined,
): LastCronRun {
   const sorted = [...(rows || [])]
      .filter((r) => r?.changes?.operation === "reconcile_run")
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
   const latest = sorted[0];
   if (!latest)
      return {
         lastRunAt: null,
         source: null,
         label: "No reconcile run recorded yet (scheduler deployment cannot be verified from inside the app).",
      };
   const source = latest.changes?.source === "cron" ? "cron" : latest.changes?.source === "admin" ? "admin" : null;
   return {
      lastRunAt: new Date(latest.createdAt).toISOString(),
      source,
      label: source === "cron" ? "Last run by scheduled cron" : source === "admin" ? "Last run manually by an admin (cron not proven)" : "Last reconcile run recorded",
   };
}

/** Dead-letter visibility: failed/rejected webhook deliveries
 * from audit rows. Payloads/tokens are never stored or shown;
 * recovery is a status refresh/reconcile, never payload replay. */
export function webhookDeadLetters(
   audit: WebhookAuditEntry[] | null | undefined,
   limit = 20,
): WebhookAuditEntry[] {
   return [...(audit || [])]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, Math.max(0, limit))
      .map((a) => ({
         provider: String(a.provider),
         outcome: String(a.outcome),
         consignmentId: a.consignmentId ? String(a.consignmentId).slice(0, 64) : null,
         createdAt: new Date(a.createdAt).toISOString(),
      }));
}
