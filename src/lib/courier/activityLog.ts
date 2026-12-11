// Deferred Batch 1: courier Activity Logs completion.
//
// Read-only aggregation over persisted records only:
// CourierShipmentEvent rows plus curated AuditLog rows. The
// audit `changes` payload may be read server-side ONLY to
// classify a row as courier-related and to extract safe
// metadata (provider id, operation name, changed key NAMES,
// switch booleans); it is never returned. Event `detail` is
// never selected by the route at all. Free text (summaries,
// actor labels, provider statuses) is redacted (emails, phone
// numbers, key/token patterns, long opaque tokens) and capped,
// so credentials or recipient PII cannot appear in a response.
//
// Inclusion is strictly courier-scoped:
//  - COURIER_* audit rows (shipment / credential / provider /
//    webhook) are courier records by construction;
//  - ORDER rows only when the diff touches courier fields or
//    carries a courier assignment operation (manual, bulk and
//    automatic assignment all persist there);
//  - SETTING rows only for the dedicated courier-automation /
//    courier-switches entities, or when the customConfig diff
//    actually changed a courier key (live-booking switches,
//    automation config, default courier, module switch, ...).
//    Unrelated order/settings activity is excluded, and the
//    internal reconcile lock never counts as courier activity.
//
// Deduplication semantics: several flows persist BOTH a
// shipment event and an audit row for one source action (same
// transaction in booking.ts / codAnalytics.ts / autoRetry.ts).
// Those pairs are merged into ONE entry (the audit row wins:
// it carries actor + summary; provider status/reference are
// filled from the event). Pairing uses, in order:
//  1. an explicit `changes.sourceEventId` when a writer stored
//     one (stable identifier, exact match);
//  2. otherwise the historical pairing key available in the
//     persisted data: same shipment id + audit operation mapped
//     to its event type(s) + timestamps within a small window
//     (15s for same-transaction pairs; 10min for auto-retry and
//     return-request, where a provider call sits between the
//     event and the audit row). Each event pairs at most once,
//     nearest timestamp first, so genuinely distinct repeated
//     actions (two status changes, a retry after a failure)
//     each keep their own entry. Unpaired events and unpaired
//     audit rows are always kept.
// A generic "Store settings updated" row whose only courier
// change is switch keys already recorded by a dedicated
// courier-switch audit row from the same save is likewise
// suppressed (or relabelled to its remaining courier keys).
//
// Coverage remains partial and is labelled as such: history
// from before these audit writes existed, and actions that
// never wrote a row, cannot be reconstructed.
import { courierEventLabel } from "./shipmentView";

export const COURIER_ACTIVITY_CATEGORIES = [
   "shipment",
   "assignment",
   "provider",
   "automation",
   "recommendation",
   "switch",
   "webhook",
   "settings",
   "other",
] as const;
export type CourierActivityCategory =
   (typeof COURIER_ACTIVITY_CATEGORIES)[number];

export interface CourierActivityEntry {
   id: string;
   source: "shipment-event" | "audit";
   category: CourierActivityCategory;
   type: string;
   label: string;
   provider: string | null;
   reference: string | null;
   providerStatus: string | null;
   actor: string | null;
   result: string;
   createdAt: string;
}

export interface CourierActivityFilters {
   category?: string | null;
   provider?: string | null;
   from?: string | null;
   to?: string | null;
}

// Live-booking + module switch keys inside customConfig.
// Mirrors COURIER_BOOKING_SETTING_KEYS in ./config and
// COURIER_MODULE_ENABLED_KEY in ../courierSubmission (kept
// literal here so this module stays pure/client-safe; a test
// pins the two lists together).
export const COURIER_SWITCH_KEYS = [
   "courierLiveBookingEnabled",
   "courierBookingEnabledSteadfast",
   "courierBookingEnabledPathao",
   "courierBookingEnabledRedx",
   "courierBookingEnabledEcourier",
   "courierBookingEnabledTaratari",
   "courierModuleEnabled",
] as const;

export const COURIER_AUTOMATION_SWITCH_KEYS = [
   "recommendationEnabled",
   "assignmentEnabled",
   "autoRetryEnabled",
   "trackingSyncEnabled",
] as const;

const SWITCH_PROVIDER: Record<string, string> = {
   courierBookingEnabledSteadfast: "steadfast",
   courierBookingEnabledPathao: "pathao",
   courierBookingEnabledRedx: "redx",
   courierBookingEnabledEcourier: "ecourier",
   courierBookingEnabledTaratari: "taratari",
};

const PROVIDER_NAME_TO_ID: Record<string, string> = {
   steadfast: "steadfast",
   "steadfast courier": "steadfast",
   pathao: "pathao",
   "pathao courier": "pathao",
   redx: "redx",
   ecourier: "ecourier",
   "e-courier": "ecourier",
   taratari: "taratari",
   "taratari express": "taratari",
};

export function normalizeActivityProvider(value: unknown): string | null {
   if (typeof value !== "string" || !value.trim()) return null;
   const raw = value.trim().slice(0, 80);
   return PROVIDER_NAME_TO_ID[raw.toLowerCase()] ?? raw;
}

export function redactActivityText(value: unknown, max = 200): string | null {
   if (typeof value !== "string" || !value.trim()) return null;
   const redacted = value
      .replace(
         /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
         "[email]",
      )
      // Bangladeshi mobiles: 01XXXXXXXXX, 8801XXXXXXXXX and
      // +8801XXXXXXXXX, with optional spaces/dashes between
      // digit groups.
      .replace(
         /(?:\+?880[\s-]?1[3-9](?:[\s-]?\d){8}|01[3-9](?:[\s-]?\d){8})\b/g,
         "[phone]",
      )
      .replace(
         /\b(phone|mobile|tel|contact)\s*[:=]\s*\+?[\d][\d\s-]{6,}\d/gi,
         "$1=[phone]",
      )
      .replace(
         /(api[-_ ]?key|secret|token|password|authorization)\s*[:=]\s*\S+/gi,
         "$1=[redacted]",
      )
      .replace(/[A-Za-z0-9+/=_-]{32,}/g, "[redacted]");
   return redacted.slice(0, max);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
   return !!v && typeof v === "object" && !Array.isArray(v);
}

function changesOf(row: any): Record<string, unknown> {
   return isPlainObject(row?.changes) ? row.changes : {};
}

function parseConfigValue(v: unknown): Record<string, unknown> {
   if (isPlainObject(v)) return v;
   if (typeof v === "string" && v.trim()) {
      try {
         const parsed = JSON.parse(v);
         return isPlainObject(parsed) ? parsed : {};
      } catch {
         return {};
      }
   }
   return {};
}

function isCourierConfigKey(key: string): boolean {
   if (key === "courierReconcileLock") return false;
   return (
      key.startsWith("courier") ||
      key.startsWith("defaultCourier") ||
      key === "outOfStockCanSubmitCourier" ||
      key === "showCourierOnReceipt"
   );
}

/**
 * Courier keys whose value differs between two customConfig
 * snapshots. Automation switch sub-keys are reported as
 * `courierAutomation.<switch>` alongside `courierAutomation`.
 * Key names only — values are never exposed by callers.
 */
export function courierConfigChangedKeys(
   before: unknown,
   after: unknown,
): string[] {
   const b = parseConfigValue(before);
   const a = parseConfigValue(after);
   const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
   const changed: string[] = [];
   for (const key of keys) {
      if (!isCourierConfigKey(key)) continue;
      if (JSON.stringify(b[key] ?? null) === JSON.stringify(a[key] ?? null))
         continue;
      changed.push(key);
      if (key === "courierAutomation") {
         const ba = parseConfigValue(b[key]);
         const aa = parseConfigValue(a[key]);
         for (const sw of COURIER_AUTOMATION_SWITCH_KEYS) {
            if ((ba[sw] === true) !== (aa[sw] === true))
               changed.push(`courierAutomation.${sw}`);
         }
      }
   }
   return changed.sort();
}

export interface CourierSwitchChange {
   from: boolean;
   to: boolean;
}

/**
 * Actual courier switch changes between two customConfig
 * snapshots (live-booking master + per-provider, module, and
 * automation switches). Defaults: booking/automation switches
 * OFF unless strictly true; the module switch is ON unless
 * explicitly false. Returns {} when nothing actually changed,
 * so callers audit only real changes. Booleans only — safe to
 * persist in an audit `changes` payload.
 */
export function courierSwitchChanges(
   before: unknown,
   after: unknown,
): Record<string, CourierSwitchChange> {
   const b = parseConfigValue(before);
   const a = parseConfigValue(after);
   const out: Record<string, CourierSwitchChange> = {};
   for (const key of COURIER_SWITCH_KEYS) {
      const from =
         key === "courierModuleEnabled" ? b[key] !== false : b[key] === true;
      const to =
         key === "courierModuleEnabled" ? a[key] !== false : a[key] === true;
      if (from !== to) out[key] = { from, to };
   }
   const ba = parseConfigValue(b.courierAutomation);
   const aa = parseConfigValue(a.courierAutomation);
   for (const sw of COURIER_AUTOMATION_SWITCH_KEYS) {
      const from = ba[sw] === true;
      const to = aa[sw] === true;
      if (from !== to) out[`courierAutomation.${sw}`] = { from, to };
   }
   return out;
}

function switchLabel(switches: Record<string, unknown>): string {
   const parts = Object.entries(switches).map(([key, v]) => {
      const to = isPlainObject(v) ? v.to === true : v === true;
      const name = key.replace(/^courierAutomation\./, "automation ");
      return `${name} ${to ? "on" : "off"}`;
   });
   return `Courier switch changed: ${parts.join(", ")}`;
}

function resultForType(type: string): string {
   if (/FAILED|AMBIGUOUS|NOT_FOUND/.test(type)) return "failed";
   if (/DUPLICATE/.test(type)) return "ignored";
   return "recorded";
}

interface InternalEntry extends CourierActivityEntry {
   _time: number;
   _rawId: string;
   _shipmentId?: string | null;
   _operation?: string | null;
   _sourceEventId?: string | null;
   _genericKeys?: string[];
   _switchKeys?: string[];
   _providers?: string[];
}

const ORDER_COURIER_FIELDS = [
   "courier",
   "courierStatus",
   "courierConsignmentId",
   "courierTrackingCode",
   "courierProviderStatus",
   "courierNote",
] as const;

function classifyAuditRow(row: any): InternalEntry | null {
   const entityType = String(row?.entityType ?? "");
   const changes = changesOf(row);
   const operation =
      typeof changes.operation === "string" ? changes.operation : null;
   const time = new Date(row?.createdAt).getTime();
   if (!Number.isFinite(time)) return null;
   const base = {
      id: `audit:${row.id}`,
      source: "audit" as const,
      actor: redactActivityText(row.actorLabel, 80),
      createdAt: new Date(time).toISOString(),
      _time: time,
      _rawId: String(row.id),
      _operation: operation,
      _sourceEventId:
         typeof changes.sourceEventId === "string"
            ? changes.sourceEventId
            : null,
   };
   const summary =
      redactActivityText(row.summary) ??
      redactActivityText(row.action) ??
      "Courier activity";
   const actionResult = String(row.action ?? "recorded").toLowerCase();

   if (entityType === "ORDER") {
      const changedFields = ORDER_COURIER_FIELDS.filter(
         (f) => f in changes,
      );
      const isAssignment =
         operation === "assignment_auto" ||
         operation === "assignment_override";
      if (!isAssignment && changedFields.length === 0) return null;
      const courierDiff = isPlainObject(changes.courier)
         ? changes.courier
         : null;
      const provider = normalizeActivityProvider(
         changes.provider ?? courierDiff?.to ?? null,
      );
      const assignmentLike =
         isAssignment ||
         changedFields.includes("courier") ||
         changedFields.includes("courierStatus");
      // Assignment summaries carry the (redacted) reason; a
      // generic order-update summary may describe non-courier
      // fields too, so synthesize a courier-only label there.
      const label = isAssignment
         ? summary
         : assignmentLike
           ? `Order courier ${changedFields.includes("courier") ? "assigned" : "status updated"}${
                provider ? `: ${provider}` : ""
             }${/\(bulk\)/i.test(String(row.summary ?? "")) ? " (bulk)" : ""}`
           : `Order courier fields updated (${changedFields.join(", ")})`;
      return {
         ...base,
         category: assignmentLike ? "assignment" : "shipment",
         type: operation ?? "ORDER_COURIER_UPDATE",
         label,
         provider,
         reference: redactActivityText(row.entityCustomId, 80),
         providerStatus: null,
         result: actionResult,
      };
   }

   if (entityType === "SETTING") {
      if (row.entityId === "courier-automation") {
         if (operation === "recommendation_generated") {
            const eligible = Array.isArray(changes.eligible)
               ? changes.eligible
               : [];
            return {
               ...base,
               category: "recommendation",
               type: operation,
               label: summary,
               provider: normalizeActivityProvider(eligible[0]),
               reference: null,
               providerStatus: null,
               result: actionResult,
               _providers: eligible
                  .map((p) => normalizeActivityProvider(p))
                  .filter((p): p is string => !!p),
            };
         }
         const switchKeys = isPlainObject(changes.changedSwitches)
            ? Object.keys(changes.changedSwitches)
            : COURIER_AUTOMATION_SWITCH_KEYS.filter(
                 (k) => typeof changes[k] === "boolean",
              ).map((k) => `courierAutomation.${k}`);
         return {
            ...base,
            category: "automation",
            type: operation ?? "automation_settings",
            label: summary,
            provider: null,
            reference: null,
            providerStatus: null,
            result: actionResult,
            _switchKeys: switchKeys,
         };
      }
      if (row.entityId === "courier-reconcile" && operation === "reconcile_run") {
         return {
            ...base,
            category: "automation",
            type: operation,
            label: summary,
            provider: null,
            reference: null,
            providerStatus: null,
            result: actionResult,
         };
      }
      if (row.entityId === "courier-switches") {
         const switches = isPlainObject(changes.switches)
            ? changes.switches
            : {};
         const keys = Object.keys(switches);
         if (keys.length === 0) return null;
         const providers = [
            ...new Set(keys.map((k) => SWITCH_PROVIDER[k]).filter(Boolean)),
         ];
         return {
            ...base,
            category: "switch",
            type: operation ?? "courier_switch_change",
            label: redactActivityText(switchLabel(switches)) ?? summary,
            provider: providers.length === 1 ? providers[0] : null,
            reference: null,
            providerStatus: null,
            result: actionResult,
            _switchKeys: keys,
            _providers: providers,
         };
      }
      // Generic store-settings row: courier-relevant only when
      // the customConfig diff changed a courier key. The diff
      // values themselves are never exposed — key names only.
      const cc = isPlainObject(changes.customConfig)
         ? changes.customConfig
         : null;
      if (!cc) return null;
      const keys = courierConfigChangedKeys(cc.from, cc.to);
      if (keys.length === 0) return null;
      return {
         ...base,
         category: genericSettingCategory(keys),
         type: "courier_settings_update",
         label: genericSettingLabel(keys),
         provider: null,
         reference: null,
         providerStatus: null,
         result: actionResult,
         _genericKeys: keys,
      };
   }

   if (entityType === "COURIER_SHIPMENT") {
      return {
         ...base,
         category: "shipment",
         type: operation ?? entityType,
         label: summary,
         provider: normalizeActivityProvider(changes.provider),
         reference: redactActivityText(row.entityCustomId, 80),
         providerStatus: null,
         result:
            operation && /failed|ambiguous/.test(operation)
               ? "failed"
               : actionResult,
         _shipmentId: typeof row.entityId === "string" ? row.entityId : null,
      };
   }

   if (entityType === "COURIER_PROVIDER" || entityType === "COURIER_CREDENTIAL") {
      const provider = normalizeActivityProvider(
         changes.provider ?? changes.adapterId ?? row.entityId,
      );
      let result = actionResult;
      if (operation === "connection_test")
         result = changes.verified === true ? "success" : "failed";
      else if (operation === "provider_delete_blocked") result = "blocked";
      else if (operation === "provider_activated") result = "activated";
      else if (operation === "provider_deactivated") result = "deactivated";
      return {
         ...base,
         category: "provider",
         type: operation ?? entityType,
         label: summary,
         provider,
         reference: redactActivityText(row.entityCustomId, 80),
         providerStatus: null,
         result,
      };
   }

   if (entityType === "COURIER_WEBHOOK") {
      return {
         ...base,
         category: "webhook",
         type: operation ?? entityType,
         label: summary,
         provider: normalizeActivityProvider(changes.provider ?? row.entityId),
         reference: redactActivityText(row.entityCustomId, 80),
         providerStatus: null,
         result:
            typeof changes.outcome === "string"
               ? changes.outcome
               : actionResult,
      };
   }

   if (entityType === "COURIER_PICKUP_LOCATION") {
      return {
         ...base,
         category: "settings",
         type: operation ?? entityType,
         label: summary,
         provider: null,
         reference: redactActivityText(row.entityCustomId, 80),
         providerStatus: null,
         result: actionResult,
      };
   }

   if (entityType.startsWith("COURIER_")) {
      return {
         ...base,
         category: "other",
         type: operation ?? entityType,
         label: summary,
         provider: normalizeActivityProvider(changes.provider),
         reference: redactActivityText(row.entityCustomId, 80),
         providerStatus: null,
         result: actionResult,
      };
   }

   return null;
}

function isSwitchKey(key: string): boolean {
   return (
      (COURIER_SWITCH_KEYS as readonly string[]).includes(key) ||
      key.startsWith("courierAutomation.")
   );
}

function genericSettingCategory(keys: string[]): CourierActivityCategory {
   if (keys.every(isSwitchKey)) return "switch";
   if (keys.includes("courierAutomation")) return "automation";
   return "settings";
}

function genericSettingLabel(keys: string[]): string {
   return `Courier settings updated (${keys.join(", ")})`;
}

// Audit operation -> shipment event type(s) written for the
// same source action, with the pairing window in ms.
const OPERATION_EVENT_PAIRS: Record<
   string,
   { types: string[]; windowMs: number }
> = {
   booking_requested: { types: ["BOOKING_REQUESTED"], windowMs: 15_000 },
   booked: { types: ["BOOKED"], windowMs: 15_000 },
   booking_failed: { types: ["BOOKING_FAILED"], windowMs: 15_000 },
   booking_ambiguous: { types: ["BOOKING_AMBIGUOUS"], windowMs: 15_000 },
   status_changed: {
      types: ["STATUS_CHANGED", "SYNC", "WEBHOOK"],
      windowMs: 15_000,
   },
   reconciled_adopted: { types: ["RECONCILED_ADOPTED"], windowMs: 15_000 },
   reconciled_not_created: {
      types: ["RECONCILED_NOT_CREATED"],
      windowMs: 15_000,
   },
   return_requested: { types: ["RETURN_REQUESTED"], windowMs: 600_000 },
   return_manual_requested: {
      types: ["RETURN_MANUAL_REQUESTED"],
      windowMs: 15_000,
   },
   return_manual_received: {
      types: ["RETURN_MANUAL_RECEIVED"],
      windowMs: 15_000,
   },
   exchange_booked: { types: ["EXCHANGE_BOOKED"], windowMs: 15_000 },
   cancel_confirmed_manual: {
      types: ["CANCEL_CONFIRMED_MANUAL"],
      windowMs: 15_000,
   },
   exception_resolved: { types: ["EXCEPTION_RESOLVED"], windowMs: 15_000 },
   auto_retry: { types: ["AUTO_RETRY_ATTEMPTED"], windowMs: 600_000 },
   cod_settlement_recorded: {
      types: ["COD_SETTLEMENT_RECORDED"],
      windowMs: 15_000,
   },
   cod_discrepancy_resolved: {
      types: ["COD_RECONCILIATION_RESOLVED"],
      windowMs: 15_000,
   },
   cod_settlement_corrected: {
      types: ["COD_SETTLEMENT_CORRECTION"],
      windowMs: 15_000,
   },
};

function dedupeEntries(entries: InternalEntry[]): InternalEntry[] {
   // Exact duplicate source rows (same id seen twice).
   const byId = new Map<string, InternalEntry>();
   for (const e of entries) if (!byId.has(e.id)) byId.set(e.id, e);
   let list = [...byId.values()];

   const events = list.filter((e) => e.source === "shipment-event");
   const removed = new Set<string>();
   const mergeInto = (audit: InternalEntry, event: InternalEntry) => {
      audit.provider = audit.provider ?? event.provider;
      audit.reference = audit.reference ?? event.reference;
      audit.providerStatus = audit.providerStatus ?? event.providerStatus;
      removed.add(event.id);
   };

   // 1. Explicit stable linkage.
   for (const audit of list) {
      if (audit.source !== "audit" || !audit._sourceEventId) continue;
      const event = events.find(
         (e) => e._rawId === audit._sourceEventId && !removed.has(e.id),
      );
      if (event) mergeInto(audit, event);
   }

   // 2. Historical pairing: same shipment + mapped type +
   //    nearest timestamp inside the window, each event once.
   for (const audit of list) {
      if (audit.source !== "audit" || !audit._shipmentId || !audit._operation)
         continue;
      const pair = OPERATION_EVENT_PAIRS[audit._operation];
      if (!pair) continue;
      let best: InternalEntry | null = null;
      let bestDelta = Infinity;
      for (const event of events) {
         if (removed.has(event.id)) continue;
         if (event._shipmentId !== audit._shipmentId) continue;
         if (!pair.types.includes(event.type)) continue;
         const delta = Math.abs(event._time - audit._time);
         if (delta <= pair.windowMs && delta < bestDelta) {
            best = event;
            bestDelta = delta;
         }
      }
      if (best) mergeInto(audit, best);
   }
   list = list.filter((e) => !removed.has(e.id));

   // 3. Generic settings row vs dedicated switch row from the
   //    same save: drop/relabel the generic row's switch keys.
   const dedicated = list.filter(
      (e) => e._switchKeys && e._switchKeys.length > 0 && !e._genericKeys,
   );
   for (const generic of list) {
      if (!generic._genericKeys) continue;
      const covered = new Set<string>();
      for (const d of dedicated) {
         if (Math.abs(d._time - generic._time) > 15_000) continue;
         for (const k of d._switchKeys ?? []) covered.add(k);
      }
      if (covered.size === 0) continue;
      const remaining = generic._genericKeys.filter((k) => !covered.has(k));
      // `courierAutomation` itself is covered only when every
      // automation switch sub-key in the generic diff was
      // recorded by the dedicated row (a rules/priority-only
      // change has no sub-keys and must survive).
      const automationSubKeys = generic._genericKeys.filter((k) =>
         k.startsWith("courierAutomation."),
      );
      const automationCovered =
         automationSubKeys.length > 0 &&
         automationSubKeys.every((k) => covered.has(k));
      const keys = automationCovered
         ? remaining.filter((k) => k !== "courierAutomation")
         : remaining;
      if (keys.length === 0) {
         removed.add(generic.id);
      } else if (keys.length < generic._genericKeys.length) {
         generic._genericKeys = keys;
         generic.label = genericSettingLabel(keys);
         generic.category = genericSettingCategory(keys);
      }
   }
   return list.filter((e) => !removed.has(e.id));
}

export function buildCourierActivity(input: {
   events: any[];
   auditRows: any[];
   limit: number;
   offset: number;
   filters?: CourierActivityFilters;
   /** True when a source scan hit its cap: total is a lower bound. */
   sourceTruncated?: boolean;
}): {
   entries: CourierActivityEntry[];
   total: number;
   truncated: boolean;
   hasMore: boolean;
   limit: number;
   offset: number;
   summary: {
      byDay: { date: string; count: number }[];
      byCategory: { category: string; count: number }[];
      byProvider: { provider: string; count: number }[];
   };
} {
   const entries: InternalEntry[] = [];
   for (const e of input.events ?? []) {
      const time = new Date(e?.createdAt).getTime();
      if (!Number.isFinite(time)) continue;
      const type = String(e.type ?? "UNKNOWN");
      entries.push({
         id: `event:${e.id}`,
         source: "shipment-event",
         category: type.startsWith("WEBHOOK")
            ? "webhook"
            : type.startsWith("AUTO_RETRY")
              ? "automation"
              : "shipment",
         type,
         label: courierEventLabel(type),
         provider: normalizeActivityProvider(e.shipment?.provider),
         reference: redactActivityText(
            e.shipment?.order?.orderId ?? e.shipment?.merchantRef,
            80,
         ),
         providerStatus: redactActivityText(e.providerStatus, 80),
         actor: null,
         result: resultForType(type),
         createdAt: new Date(time).toISOString(),
         _time: time,
         _rawId: String(e.id),
         _shipmentId:
            typeof e.shipmentId === "string"
               ? e.shipmentId
               : typeof e.shipment?.id === "string"
                 ? e.shipment.id
                 : null,
      });
   }
   for (const row of input.auditRows ?? []) {
      const entry = classifyAuditRow(row);
      if (entry) entries.push(entry);
   }

   let list = dedupeEntries(entries);

   const filters = input.filters ?? {};
   if (filters.category && filters.category !== "all")
      list = list.filter((e) => e.category === filters.category);
   if (filters.provider) {
      const wanted = normalizeActivityProvider(filters.provider);
      list = list.filter(
         (e) =>
            wanted !== null &&
            [e.provider, ...(e._providers ?? [])].some(
               (p) => p !== null && p.toLowerCase() === wanted.toLowerCase(),
            ),
      );
   }
   const from = filters.from ? new Date(filters.from).getTime() : NaN;
   const to = filters.to ? new Date(filters.to).getTime() : NaN;
   if (Number.isFinite(from)) list = list.filter((e) => e._time >= from);
   if (Number.isFinite(to)) list = list.filter((e) => e._time <= to);

   // Stable ordering: newest first, id as deterministic tiebreak.
   list.sort(
      (x, y) => y._time - x._time || y.id.localeCompare(x.id),
   );

   const limit = Math.min(100, Math.max(1, input.limit || 20));
   const offset = Math.max(0, input.offset || 0);
   const total = list.length;
   const page = list.slice(offset, offset + limit).map((e) => ({
      id: e.id,
      source: e.source,
      category: e.category,
      type: e.type,
      label: e.label,
      provider: e.provider,
      reference: e.reference,
      providerStatus: e.providerStatus,
      actor: e.actor,
      result: e.result,
      createdAt: e.createdAt,
   }));
   // Graph summary over the full filtered (deduped) list, not
   // just the page — same persisted records, counts only.
   const dayCounts = new Map<string, number>();
   const categoryCounts = new Map<string, number>();
   const providerCounts = new Map<string, number>();
   for (const e of list) {
      const day = e.createdAt.slice(0, 10);
      dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
      categoryCounts.set(e.category, (categoryCounts.get(e.category) ?? 0) + 1);
      const provider = e.provider ?? "Not recorded";
      providerCounts.set(provider, (providerCounts.get(provider) ?? 0) + 1);
   }
   const summary = {
      byDay: [...dayCounts.entries()]
         .sort(([a], [b]) => a.localeCompare(b))
         .slice(-14)
         .map(([date, count]) => ({ date, count })),
      byCategory: [...categoryCounts.entries()]
         .sort((a, b) => b[1] - a[1])
         .map(([category, count]) => ({ category, count })),
      byProvider: [...providerCounts.entries()]
         .sort((a, b) => b[1] - a[1])
         .map(([provider, count]) => ({ provider, count })),
   };
   return {
      entries: page,
      total,
      summary,
      truncated: input.sourceTruncated === true,
      hasMore: offset + page.length < total,
      limit,
      offset,
   };
}
