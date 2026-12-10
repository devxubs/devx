/**
 * Shipment timeline / exception view model (Phase 5 Batch B).
 * Pure and client-safe: no DB, no provider calls. It only
 * classifies records that already exist — provider events are
 * never fabricated, and stale status is labelled stale, never
 * presented as current.
 */

export type CourierEventSource = "provider" | "system";

/** Events written from an actual provider observation/response. */
const PROVIDER_EVENT_TYPES: ReadonlySet<string> = new Set([
   "BOOKED", // provider create response accepted the parcel
   "STATUS_CHANGED",
   "SYNC", // polling status observation
   "WEBHOOK", // provider callback
   "RECONCILIATION_FOUND", // provider lookup found the parcel
   "CANCELLED", // provider-confirmed cancellation
   "RETURN_REQUESTED", // provider accepted the return request
   "RETURN_IN_PROGRESS", // provider return-progress status observed
   "RETURN_RECEIVED", // provider status confirmed return received
]);

export function courierEventSource(type: string): CourierEventSource {
   return PROVIDER_EVENT_TYPES.has(type) ? "provider" : "system";
}

const EVENT_LABELS: Record<string, string> = {
   BOOKING_REQUESTED: "Booking requested",
   BOOKED: "Booked with provider",
   BOOKING_FAILED: "Booking failed",
   BOOKING_AMBIGUOUS: "Booking outcome uncertain",
   STATUS_CHANGED: "Provider status update",
   SYNC: "Status synced from provider",
   WEBHOOK: "Provider webhook update",
   RECONCILIATION_NOT_FOUND: "Reconciliation: not found at provider",
   RECONCILIATION_FOUND: "Reconciliation: found at provider",
   RECONCILED_ADOPTED: "Consignment adopted after reconciliation",
   RECONCILED_NOT_CREATED: "Confirmed not created at provider",
   RETURN_REQUEST_CLAIMED: "Return request in progress",
   RETURN_REQUESTED: "Return requested",
   RETURN_REQUEST_AMBIGUOUS: "Return outcome uncertain",
   RETURN_IN_PROGRESS: "Return in progress (provider)",
   RETURN_RECEIVED: "Return received (provider confirmed)",
   RETURN_MANUAL_REQUESTED: "Return requested in provider panel (staff confirmed)",
   RETURN_MANUAL_RECEIVED: "Return received (staff confirmed in panel)",
   EXCHANGE_BOOKED: "Exchange shipment booked",
   EXCHANGE_LINKED: "Exchange of original shipment",
   CANCELLED: "Cancelled (provider confirmed)",
   CANCEL_CONFIRMED_MANUAL: "Cancellation confirmed manually (provider panel)",
   EXCEPTION_RESOLVED: "Exception reviewed by staff",
   SYNC_FAILED: "Status sync failed",
   WEBHOOK_DUPLICATE: "Duplicate provider webhook ignored",
   AUTO_RETRY_ATTEMPTED: "Automatic retry attempted",
   AUTO_RETRY_SUCCEEDED: "Automatic retry succeeded",
   AUTO_RETRY_FAILED: "Automatic retry failed",
   STAFF_NOTE: "Staff note",
};

export function courierEventLabel(type: string): string {
   return EVENT_LABELS[type] || type.replace(/_/g, " ").toLowerCase()
      .replace(/^\w/, (c) => c.toUpperCase());
}

export interface TimelineEntry {
   id: string;
   type: string;
   source: CourierEventSource;
   label: string;
   description: string;
   providerStatus: string | null;
   createdAt: string;
}

function eventDescription(e: any): string {
   const detail = e?.detail && typeof e.detail === "object" ? e.detail : {};
   const parts: string[] = [];
   if (e?.providerStatus) parts.push(`Provider status: ${e.providerStatus}`);
   if (detail.mappedState) parts.push(`Mapped state: ${detail.mappedState}`);
   if (typeof detail.reason === "string" && detail.reason.trim())
      parts.push(detail.reason.trim());
   if (typeof detail.note === "string" && detail.note.trim())
      parts.push(detail.note.trim());
   if (typeof detail.error === "string" && detail.error.trim())
      parts.push(detail.error.trim());
   if (detail.confirmedBy) parts.push(`Confirmed by ${detail.confirmedBy}`);
   if (detail.reviewedBy) parts.push(`Reviewed by ${detail.reviewedBy}`);
   return parts.join(" · ");
}

/** Chronological (oldest first), append-only history preserved. */
export function buildShipmentTimeline(events: any[] | null | undefined): TimelineEntry[] {
   return [...(events || [])]
      .sort((a, b) => {
         const t = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
         return t !== 0 ? t : String(a.id).localeCompare(String(b.id));
      })
      .map((e) => ({
         id: String(e.id),
         type: String(e.type),
         source: courierEventSource(String(e.type)),
         label: courierEventLabel(String(e.type)),
         description: eventDescription(e),
         providerStatus: e.providerStatus ?? null,
         createdAt: new Date(e.createdAt).toISOString(),
      }));
}

/**
 * Clickable tracking URL only from a configured template with a
 * real placeholder ({trackingId} per schema, also accepting
 * {trackingCode}/{consignmentId}) and a real code. Anything
 * else returns null — no guessed provider URLs, no javascript:
 * or credential-bearing URLs, value always encoded.
 */
export function buildTrackingUrl(
   template: string | null | undefined,
   trackingCode: string | null | undefined,
   consignmentId?: string | null,
): string | null {
   const raw = String(template || "").trim();
   if (!raw) return null;
   const code = String(trackingCode || "").trim();
   const consignment = String(consignmentId || "").trim();
   let url = raw;
   let replaced = false;
   if (url.includes("{trackingId}") || url.includes("{trackingCode}")) {
      if (!code && !consignment) return null;
      url = url
         .replaceAll("{trackingId}", encodeURIComponent(code || consignment))
         .replaceAll("{trackingCode}", encodeURIComponent(code || consignment));
      replaced = true;
   }
   if (url.includes("{consignmentId}")) {
      if (!consignment && !code) return null;
      url = url.replaceAll("{consignmentId}", encodeURIComponent(consignment || code));
      replaced = true;
   }
   if (!replaced || /[{}]/.test(url)) return null;
   try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      if (!parsed.hostname || parsed.username || parsed.password) return null;
      return parsed.toString();
   } catch {
      return null;
   }
}

/**
 * Provider-aware stale thresholds (hours). Webhook providers
 * (Steadfast/REDX) normally push updates, so a day of silence
 * is stale; polling providers (Pathao/eCourier) sync via the
 * reconcile cron, so 6h. Taratari has no sync at all — null,
 * reported as unsupported, never as stale-or-current.
 */
export const STALE_THRESHOLD_HOURS: Record<string, number | null> = {
   steadfast: 24,
   redx: 24,
   pathao: 6,
   ecourier: 6,
   taratari: null,
};

export type SyncState = "fresh" | "stale" | "never" | "unsupported" | "terminal";

const TERMINAL = new Set(["Delivered", "Returned", "Cancelled"]);

export function shipmentSyncState(
   shipment: any,
   now: Date = new Date(),
): { state: SyncState; staleHours: number | null; thresholdHours: number | null } {
   const threshold = STALE_THRESHOLD_HOURS[shipment?.provider] ?? null;
   if (shipment?.bookingState === "FAILED" || TERMINAL.has(shipment?.shipmentState))
      return { state: "terminal", staleHours: null, thresholdHours: threshold };
   if (threshold === null)
      return { state: "unsupported", staleHours: null, thresholdHours: null };
   if (shipment?.bookingState !== "BOOKED")
      return { state: "never", staleHours: null, thresholdHours: threshold };
   if (!shipment?.lastSyncAt)
      return { state: "never", staleHours: null, thresholdHours: threshold };
   const hours = (now.getTime() - new Date(shipment.lastSyncAt).getTime()) / 3_600_000;
   return {
      state: hours > threshold ? "stale" : "fresh",
      staleHours: Math.max(0, Math.round(hours * 10) / 10),
      thresholdHours: threshold,
   };
}

export type ExceptionReason =
   | "failed" | "ambiguous" | "return_ambiguous" | "return_stale" | "held" | "exception" | "stale" | "never_synced";

export function shipmentExceptionReasons(
   shipment: any,
   now: Date = new Date(),
): ExceptionReason[] {
   const reasons: ExceptionReason[] = [];
   if (shipment?.bookingState === "FAILED") reasons.push("failed");
   if (shipment?.bookingState === "BOOKING") reasons.push("ambiguous");
   const events: any[] = shipment?.events || [];
   const hasReturnAmbiguous = events.some((e) => e.type === "RETURN_REQUEST_AMBIGUOUS")
      && !events.some((e) => e.type === "RETURN_REQUESTED" &&
         new Date(e.createdAt) > new Date(events.find((x) => x.type === "RETURN_REQUEST_AMBIGUOUS")?.createdAt || 0));
   if (hasReturnAmbiguous && !TERMINAL.has(shipment?.shipmentState)) reasons.push("return_ambiguous");
   // Return exception: requested (API or manual) >72h ago with
   // no provider/staff-confirmed receipt and not terminal.
   const returnReq = events
      .filter((e) => ["RETURN_REQUESTED", "RETURN_MANUAL_REQUESTED"].includes(e.type))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
   if (returnReq && !TERMINAL.has(shipment?.shipmentState)
      && !events.some((e) => ["RETURN_RECEIVED", "RETURN_MANUAL_RECEIVED"].includes(e.type))
      && now.getTime() - new Date(returnReq.createdAt).getTime() > 72 * 3_600_000)
      reasons.push("return_stale");
   if (shipment?.shipmentState === "Hold") reasons.push("held");
   if (shipment?.shipmentState === "Exception") reasons.push("exception");
   const sync = shipmentSyncState(shipment, now);
   if (sync.state === "stale") reasons.push("stale");
   if (sync.state === "never" && shipment?.bookingState === "BOOKED") reasons.push("never_synced");
   return reasons;
}

export type ReturnStage =
   | "none" | "requested" | "in_progress" | "received" | "ambiguous" | "manual_requested" | "manual_received";

/**
 * Derive return progression ONLY from recorded events + the
 * provider-confirmed shipment state. Never invents a stage:
 * no return event and no Returned state means "none".
 */
export function shipmentReturnStage(shipment: any): ReturnStage {
   const events: any[] = shipment?.events || [];
   const has = (t: string) => events.some((e) => e.type === t);
   if (has("RETURN_MANUAL_RECEIVED")) return "manual_received";
   if (has("RETURN_RECEIVED") || shipment?.shipmentState === "Returned") return "received";
   if (has("RETURN_REQUEST_AMBIGUOUS") && !has("RETURN_REQUESTED")) return "ambiguous";
   if (has("RETURN_IN_PROGRESS")) return "in_progress";
   if (has("RETURN_REQUESTED")) return "requested";
   if (has("RETURN_MANUAL_REQUESTED")) return "manual_requested";
   return "none";
}

/** Exchange linkage recorded in event detail (no schema). */
export function shipmentExchangeInfo(shipment: any): {
   isExchange: boolean; parentShipmentId: string | null; exchangeShipmentId: string | null;
} {
   const events: any[] = shipment?.events || [];
   const linked = events.find((e) => e.type === "EXCHANGE_LINKED");
   const booked = events.find((e) => e.type === "EXCHANGE_BOOKED");
   return {
      isExchange: !!linked,
      parentShipmentId: linked?.detail?.parentShipmentId ?? null,
      exchangeShipmentId: booked?.detail?.exchangeShipmentId ?? null,
   };
}

export interface ShipmentListFilters {
   provider?: string | null;
   bookingState?: string | null;
   shipmentState?: string | null;
   exceptionOnly?: boolean;
   syncState?: string | null;
   dateFrom?: string | null;
   dateTo?: string | null;
   search?: string | null;
}

export function filterShipments<T extends Record<string, any>>(
   shipments: T[],
   filters: ShipmentListFilters,
   now: Date = new Date(),
): T[] {
   const from = filters.dateFrom ? new Date(filters.dateFrom).getTime() : null;
   const to = filters.dateTo ? new Date(filters.dateTo).getTime() : null;
   const search = String(filters.search || "").trim().toLowerCase();
   return shipments.filter((s) => {
      if (filters.provider && s.provider !== filters.provider) return false;
      if (filters.bookingState && s.bookingState !== filters.bookingState) return false;
      if (filters.shipmentState && s.shipmentState !== filters.shipmentState) return false;
      const booked = new Date(s.bookedAt || s.createdAt).getTime();
      if (from !== null && Number.isFinite(from) && booked < from) return false;
      if (to !== null && Number.isFinite(to) && booked > to) return false;
      if (filters.exceptionOnly && shipmentExceptionReasons(s, now).length === 0) return false;
      if (filters.syncState && shipmentSyncState(s, now).state !== filters.syncState) return false;
      if (search) {
         const hay = [s.merchantRef, s.consignmentId, s.trackingCode, s.provider, s.order?.orderId, s.orderId]
            .filter(Boolean).join(" ").toLowerCase();
         if (!hay.includes(search)) return false;
      }
      return true;
   });
}

/** Capability-safe exception actions; ambiguous stays locked. */
export function exceptionActions(shipment: any): {
   canRefresh: boolean; canRetry: boolean; canReconcile: boolean;
   canCancel: boolean; canManualCancelConfirm: boolean; locked: boolean;
} {
   const terminal = shipment?.bookingState === "FAILED" || TERMINAL.has(shipment?.shipmentState);
   const trackingCapable = ["steadfast", "pathao", "redx", "ecourier"].includes(shipment?.provider);
   const cancelCapable = ["redx", "ecourier"].includes(shipment?.provider);
   return {
      canRefresh: shipment?.bookingState === "BOOKED" && !terminal && trackingCapable,
      canRetry: shipment?.bookingState === "FAILED",
      canReconcile: shipment?.bookingState === "BOOKING",
      canCancel: shipment?.bookingState === "BOOKED" && !terminal && cancelCapable,
      canManualCancelConfirm: shipment?.bookingState === "BOOKED" && !terminal && !cancelCapable,
      locked: shipment?.bookingState === "BOOKING",
   };
}

export function enrichShipment(
   shipment: any,
   providerRow?: { trackingEnabled?: boolean | null; trackingUrlTemplate?: string | null } | null,
   now: Date = new Date(),
) {
   const sync = shipmentSyncState(shipment, now);
   const reasons = shipmentExceptionReasons(shipment, now);
   return {
      ...shipment,
      timeline: buildShipmentTimeline(shipment?.events),
      trackingUrl: providerRow?.trackingEnabled === false
         ? null
         : buildTrackingUrl(providerRow?.trackingUrlTemplate, shipment?.trackingCode, shipment?.consignmentId),
      syncState: sync.state,
      staleHours: sync.staleHours,
      staleThresholdHours: sync.thresholdHours,
      exceptionReasons: reasons,
      returnStage: shipmentReturnStage(shipment),
      exchange: shipmentExchangeInfo(shipment),
      isException: reasons.length > 0,
      actions: exceptionActions(shipment),
   };
}
