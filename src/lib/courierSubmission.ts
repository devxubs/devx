/**
 * Courier submission helpers (O3/O4) — pure, client-safe.
 *
 * One shared source for:
 *   - the SUPPORTED courier statuses. This is the exact list the
 *     orders-list bulk courier action already offered
 *     (BULK_COURIER_STATUSES in Order/Table.tsx) and it matches the
 *     internal vocabulary the provider status mapping produces
 *     (src/lib/courier/statusMap.ts: Pending, In Courier, Delivered,
 *     Cancelled, plus Returned/Hold used across order handling).
 *     No status is invented here — the list is only relocated so
 *     the bulk UI, the settings UI, the settings API and the bulk
 *     API all validate against the same values.
 *   - the "Default Courier Status" setting (O4), persisted in the
 *     settings singleton's JSON customConfig blob under
 *     `defaultCourierStatus` — the same mechanism as the existing
 *     defaultExpenseCategory setting, so no schema change.
 *   - partitioning a bulk courier submission's per-order results
 *     into the succeeded set (whose invoices print, O3) and the
 *     failed set (reported to the user, never printed).
 */

export const COURIER_STATUSES = [
   "Pending",
   "In Courier",
   "Delivered",
   "Returned",
   "Hold",
   "Cancelled",
] as const;

export type CourierStatus = (typeof COURIER_STATUSES)[number];

/**
 * Courier names (Phase B): this module is the single source of
 * truth for every courier picker — bulk assignment, order
 * create, Quick Edit, and Settings → Delivery Defaults.
 *
 * API providers (Steadfast, Pathao, REDX, eCourier,
 * Taratari Express) are offered as API options ONLY when their
 * credentials are configured (the server decides; see
 * GET /api/courier/options). Their canonical labels are exactly
 * "Steadfast", "Pathao", "REDX", "eCourier" and
 * "Taratari Express" — the strings written to Order.courier.
 * Taratari Express is create-only (no documented status API).
 * Manual couriers are name-only workflows; Paperfly and
 * CarryBee are BLOCKED (panel-gated official docs) and are
 * never presented as live integrations.
 *
 * Assignment dialogs are free-text (freeSolo), so these lists
 * are a convenience, never a restriction: custom manual names
 * stay supported. Historical Order.courier values (e.g. the
 * legacy Quick Edit string "Steadfast Courier") are never
 * normalised or rewritten by anything here.
 */
export const API_COURIER_NAMES = [
   "Steadfast",
   "Pathao",
   "REDX",
   "eCourier",
   "Taratari Express",
] as const;

/**
 * API-blocked registry providers (owner cleanup 2026-12-10):
 * no authoritative API documentation/access, so they are
 * hidden from Courier Settings and every new/edit Order
 * courier selector. Metadata stays in COURIER_REGISTRY_NAMES
 * and capabilities.ts for a future verified integration.
 * Historical Order.courier values and existing provider /
 * shipment / event records are never deleted or rewritten.
 */
export const BLOCKED_COURIER_NAMES = [
   "Paperfly", "CarryBee", "Sundarban", "RX Courier", "Bahok",
   "DigiBox", "Courier Fast", "S A Paribahan", "AJR Courier",
   "Janani Courier", "Shodagor Express", "Karatoa Courier",
   "USB Courier",
] as const;

/** Legacy selector spellings of blocked providers. */
const BLOCKED_COURIER_ALIASES = ["SA Paribahan", "Janani Express"];

export function isBlockedCourierName(name: string): boolean {
   const normalized = String(name || "").trim().toLowerCase();
   return [...BLOCKED_COURIER_NAMES, ...BLOCKED_COURIER_ALIASES]
      .some((blocked) => blocked.toLowerCase() === normalized);
}

/** Providers offered in active selection (Add Courier etc.). */
export const ACTIVE_COURIER_REGISTRY_NAMES = API_COURIER_NAMES;

// Fallback only, used when the dynamic provider table is
// unavailable; active providers normally come from the database.
export const MANUAL_COURIER_NAMES = [
   "Delivery Tiger", "PandaGo",
   "Manual/Direct",
   "Home Delivery",
   "Store Pickup",
   "In-House Delivery",
] as const;

/**
 * Every offered courier name, API providers first. Kept for
 * callers that need one flat list; grouped pickers should use
 * buildCourierOptions so unconfigured API providers are not
 * presented as available integrations.
 */
export const COURIER_NAMES = [
   ...API_COURIER_NAMES,
   ...MANUAL_COURIER_NAMES,
] as const;

export interface CourierOptionGroups {
   /** Configured API provider labels, canonical, deduplicated. */
   api: string[];
   /** Manual courier names, deduplicated, API labels excluded. */
   manual: string[];
}

/**
 * Build the grouped assignment options from the configured API
 * provider labels (as returned by GET /api/courier/options).
 * Unknown or duplicate labels are dropped — only the canonical
 * API labels can ever appear in the API group, so an
 * unconfigured provider cannot be offered as an integration.
 */
export function buildCourierOptions(
   configuredApiLabels: readonly string[] | null | undefined,
   manualNames?: readonly string[] | null,
): CourierOptionGroups {
   const configured = new Set(
      (configuredApiLabels || []).map((label) => String(label).trim()),
   );
   const api = API_COURIER_NAMES.filter((label) => configured.has(label));
   const manualSource = manualNames && manualNames.length > 0 ? manualNames : MANUAL_COURIER_NAMES;
   const manual = [...new Set(manualSource.map((n) => String(n).trim()).filter(Boolean))].filter(
      (name) => !(API_COURIER_NAMES as readonly string[]).includes(name)
         && !isBlockedCourierName(name),
   );
   return { api: [...api], manual: [...manual] };
}

export interface DefaultCourierSelection {
   /** The courier name to pre-select, exactly as it will be stored. */
   value: string;
   /** Which group the pre-selection belongs to. */
   group: "api" | "manual";
}

/**
 * Resolve the Default Courier setting into an initial dialog
 * selection (Phase B):
 *   - default matches a CONFIGURED API provider (case/space
 *     tolerant) → that API option, canonical label;
 *   - default names an UNCONFIGURED API provider → preserved
 *     verbatim as a manual/free-text selection (never silently
 *     dropped, never treated as a live API submission);
 *   - anything else → manual/free-text, verbatim.
 * Returns null when no default is configured.
 */
export function resolveDefaultCourierSelection(
   defaultName: string | null | undefined,
   configuredApiLabels: readonly string[] | null | undefined,
): DefaultCourierSelection | null {
   const trimmed = String(defaultName || "").trim();
   if (!trimmed) return null;
   const { api } = buildCourierOptions(configuredApiLabels);
   const match = api.find(
      (label) => label.toLowerCase() === trimmed.toLowerCase(),
   );
   if (match) return { value: match, group: "api" };
   return { value: trimmed, group: "manual" };
}

/** customConfig key the Default Courier (name) setting lives under. */
export const DEFAULT_COURIER_NAME_KEY = "defaultCourierName";

/**
 * The configured Default Courier name from a settings
 * customConfig blob, or null when unset. The name is free text
 * (the bulk dialog accepts any name); it is only trimmed and
 * length-capped here — never validated against COURIER_NAMES.
 */
export function resolveDefaultCourierName(
   customConfig: unknown,
): string | null {
   if (
      !customConfig ||
      typeof customConfig !== "object" ||
      Array.isArray(customConfig)
   ) {
      return null;
   }
   const raw = (customConfig as Record<string, unknown>)[
      DEFAULT_COURIER_NAME_KEY
   ];
   if (typeof raw !== "string") return null;
   const trimmed = raw.trim();
   return trimmed ? trimmed.slice(0, 60) : null;
}

export type DefaultCourierNameValidation =
   | { ok: true; value: string | null }
   | { ok: false; message: string };

/**
 * Validate a candidate Default Courier name VALUE. Empty / null /
 * undefined mean "unset" and are valid. Any other value must be
 * a string of at most 60 characters (after trimming).
 */
export function validateDefaultCourierNameValue(
   value: unknown,
): DefaultCourierNameValidation {
   if (value === undefined || value === null) return { ok: true, value: null };
   if (typeof value !== "string") {
      return { ok: false, message: `${DEFAULT_COURIER_NAME_KEY} must be a string.` };
   }
   const trimmed = value.trim();
   if (!trimmed) return { ok: true, value: null };
   if (trimmed.length > 60) {
      return {
         ok: false,
         message: `${DEFAULT_COURIER_NAME_KEY} must be at most 60 characters.`,
      };
   }
   return { ok: true, value: trimmed };
}

/** Validate the defaultCourierName key inside a customConfig payload. */
export function validateDefaultCourierNameInConfig(
   customConfig: unknown,
): DefaultCourierNameValidation {
   if (
      !customConfig ||
      typeof customConfig !== "object" ||
      Array.isArray(customConfig) ||
      !(DEFAULT_COURIER_NAME_KEY in customConfig)
   ) {
      return { ok: true, value: null };
   }
   return validateDefaultCourierNameValue(
      (customConfig as Record<string, unknown>)[DEFAULT_COURIER_NAME_KEY],
   );
}

/** customConfig key the Default Courier Status setting lives under. */
export const DEFAULT_COURIER_STATUS_KEY = "defaultCourierStatus";

/**
 * Canonicalise a raw value to a supported courier status.
 * Case-insensitive and whitespace-tolerant ("in courier" →
 * "In Courier"); anything outside the supported list → null.
 */
export function normalizeCourierStatus(value: unknown): CourierStatus | null {
   if (typeof value !== "string") return null;
   const needle = value.trim().toLowerCase();
   if (!needle) return null;
   return (
      COURIER_STATUSES.find((s) => s.toLowerCase() === needle) ?? null
   );
}

export function isSupportedCourierStatus(
   value: unknown,
): value is CourierStatus {
   return normalizeCourierStatus(value) !== null;
}

export type DefaultCourierStatusValidation =
   | { ok: true; value: CourierStatus | null }
   | { ok: false; message: string };

/**
 * Validate a candidate Default Courier Status VALUE (O4).
 * Empty string / null / undefined mean "unset" and are valid —
 * unset preserves the pre-O4 behaviour exactly. Any other value
 * must be a supported courier status.
 */
export function validateDefaultCourierStatusValue(
   value: unknown,
): DefaultCourierStatusValidation {
   if (value === undefined || value === null) return { ok: true, value: null };
   if (typeof value === "string" && value.trim() === "") {
      return { ok: true, value: null };
   }
   const normalized = normalizeCourierStatus(value);
   if (!normalized) {
      return {
         ok: false,
         message: `${DEFAULT_COURIER_STATUS_KEY} must be one of ${COURIER_STATUSES.join(", ")} (or empty to leave it unset).`,
      };
   }
   return { ok: true, value: normalized };
}

/**
 * Validate the defaultCourierStatus key inside a customConfig
 * payload, as received by PUT /api/settings. A config without the
 * key (or a non-object config, which the settings route stores
 * as given) has nothing to reject.
 */
export function validateDefaultCourierStatusInConfig(
   customConfig: unknown,
): DefaultCourierStatusValidation {
   if (
      !customConfig ||
      typeof customConfig !== "object" ||
      Array.isArray(customConfig) ||
      !(DEFAULT_COURIER_STATUS_KEY in customConfig)
   ) {
      return { ok: true, value: null };
   }
   return validateDefaultCourierStatusValue(
      (customConfig as Record<string, unknown>)[DEFAULT_COURIER_STATUS_KEY],
   );
}

/**
 * The configured Default Courier Status from a settings
 * customConfig blob, or null when unset — including when a stale
 * unsupported value is somehow stored (an invalid stored value
 * must never leak into a submission; it behaves as unset).
 */
export function resolveDefaultCourierStatus(
   customConfig: unknown,
): CourierStatus | null {
   if (
      !customConfig ||
      typeof customConfig !== "object" ||
      Array.isArray(customConfig)
   ) {
      return null;
   }
   return normalizeCourierStatus(
      (customConfig as Record<string, unknown>)[DEFAULT_COURIER_STATUS_KEY],
   );
}

export type SubmittedCourierStatusResolution =
   | { ok: true; courierStatus: CourierStatus | undefined }
   | { ok: false; message: string };

/**
 * Decide the courierStatus a bulk courier submission applies (O4):
 *   - the caller PROVIDED a non-empty status → that status,
 *     validated against the supported list (invalid → not ok);
 *   - the caller provided an explicit empty status → "keep
 *     current": no status is applied, and the configured default
 *     does NOT override an explicit choice;
 *   - the caller did not provide the field at all → the configured
 *     Default Courier Status applies when set; when unset, no
 *     status is applied (the exact pre-O4 behaviour).
 */
export function resolveSubmittedCourierStatus(opts: {
   provided: boolean;
   value: unknown;
   customConfig: unknown;
}): SubmittedCourierStatusResolution {
   if (opts.provided) {
      if (
         opts.value === undefined ||
         opts.value === null ||
         (typeof opts.value === "string" && opts.value.trim() === "")
      ) {
         return { ok: true, courierStatus: undefined };
      }
      const normalized = normalizeCourierStatus(opts.value);
      if (!normalized) {
         return {
            ok: false,
            message: `courierStatus must be one of ${COURIER_STATUSES.join(", ")}.`,
         };
      }
      return { ok: true, courierStatus: normalized };
   }
   return {
      ok: true,
      courierStatus: resolveDefaultCourierStatus(opts.customConfig) ?? undefined,
   };
}

// ---------------------------------------------------------------------------
// O3: bulk submission results → print set
// ---------------------------------------------------------------------------

export interface BulkOrderResultLike {
   id: string;
   orderId?: string;
   ok: boolean;
   error?: string;
   note?: string;
}

/** Split per-order bulk results into succeeded / failed, order kept. */
export function partitionBulkResults<T extends BulkOrderResultLike>(
   results: readonly T[] | null | undefined,
): { succeeded: T[]; failed: T[] } {
   const succeeded: T[] = [];
   const failed: T[] = [];
   for (const r of results || []) {
      if (r?.ok) succeeded.push(r);
      else if (r) failed.push(r);
   }
   return { succeeded, failed };
}

/**
 * The rows whose invoices print after a bulk courier submission:
 * exactly the rows whose per-order result succeeded, in the rows'
 * own order. Failed orders are never in the print set; a total
 * failure yields an empty set (the caller must not open print).
 */
export function selectCourierPrintRows<T extends { id: string }>(
   rows: readonly T[],
   results: readonly BulkOrderResultLike[] | null | undefined,
): T[] {
   const { succeeded } = partitionBulkResults(results);
   const okIds = new Set(succeeded.map((r) => String(r.id)));
   return (rows || []).filter((row) => okIds.has(String(row.id)));
}

/** "ORD_12 (Order not found (or deleted)), ORD_13 (Update failed)". */
export function formatFailedOrdersSummary(
   failed: readonly BulkOrderResultLike[],
): string {
   return (failed || [])
      .map((r) => `${r.orderId || r.id} (${r.error || "Failed"})`)
      .join(", ");
}

/**
 * Phase 3 provider registry (owner-approved 2026-12-10): names
 * offered in the Add Courier dropdown. ONLY Steadfast/Pathao/
 * REDX/eCourier/Taratari Express have API adapters (Taratari
 * create-only; Shodagor/Karatoa/USB blocked — no official API
 * contracts); every other registry name
 * (incl. BLOCKED Paperfly/CarryBee) creates a MANUAL
 * provider (configuration-only/manual classification) — never
 * presented as API-connected. Adding is always explicit; the
 * provider list stays empty until the user adds one.
 */
export const COURIER_REGISTRY_NAMES = [
   "CarryBee", "Pathao", "Steadfast", "REDX", "eCourier", "Paperfly",
   "RX Courier", "Sundarban", "Bahok", "DigiBox", "Courier Fast",
   "S A Paribahan", "AJR Courier", "Janani Courier", "Shodagor Express",
   "Karatoa Courier", "USB Courier", "Taratari Express",
] as const;

/**
 * Registry name → server adapter id for API providers. Explicit
 * mapping (never name.toLowerCase()): "Taratari Express" maps to
 * "taratari", not "taratari express".
 */
export const API_REGISTRY_ADAPTER_IDS: Record<string, string> = {
   Steadfast: "steadfast",
   Pathao: "pathao",
   REDX: "redx",
   eCourier: "ecourier",
   "Taratari Express": "taratari",
};

/**
 * Client-safe capability labels for Settings display (Batch B).
 * Mirrors COURIER_CAPABILITY_DECLARATIONS in
 * src/lib/courier/capabilities.ts (server source of truth);
 * tests/courier-capabilities.test.ts asserts they never drift.
 * Only supported capabilities are listed — absence means
 * unsupported, never implied.
 */
export const API_PROVIDER_CAPABILITY_LABELS: Record<string, string[]> = {
   steadfast: ["Create", "Tracking", "Return", "Test connection"],
   redx: ["Create", "Tracking", "Cancel", "Area lookup", "Charge quote", "Test connection"],
   pathao: ["Create", "Tracking", "Area lookup", "Charge quote", "Test connection"],
   ecourier: ["Create", "Tracking", "Cancel (Initiated only)", "Area lookup", "Test connection"],
   taratari: ["Create only", "Area lookup", "Test connection"],
};

export function registryAdapterId(name: string): string | null {
   return API_REGISTRY_ADAPTER_IDS[name] ?? null;
}

export function isApiRegistryName(name: string): boolean {
   return registryAdapterId(name) !== null;
}

/**
 * Phase 3 General Courier Configuration — customConfig keys.
 * courierModuleEnabled defaults ENABLED (only explicit false
 * disables) so existing behavior is unchanged until an admin
 * turns it off. COD charge % is configuration/display only; it
 * never changes order financial records.
 */
export const COURIER_MODULE_ENABLED_KEY = "courierModuleEnabled";
export const DEFAULT_COURIER_NOTE_KEY = "defaultCourierNote";
export const DEFAULT_COD_CHARGE_PERCENT_KEY = "defaultCodChargePercent";
export const DEFAULT_PARCEL_WEIGHT_KEY = "defaultParcelWeightKg";
export const DEFAULT_SEND_ITEM_DESCRIPTION_KEY = "defaultSendItemDescription";

function cfgRecord(customConfig: unknown): Record<string, unknown> {
   return customConfig && typeof customConfig === "object" && !Array.isArray(customConfig)
      ? (customConfig as Record<string, unknown>) : {};
}

export function resolveCourierModuleEnabled(customConfig: unknown): boolean {
   return cfgRecord(customConfig)[COURIER_MODULE_ENABLED_KEY] !== false;
}

export function resolveDefaultCourierNote(customConfig: unknown): string | null {
   const raw = cfgRecord(customConfig)[DEFAULT_COURIER_NOTE_KEY];
   if (typeof raw !== "string") return null;
   const trimmed = raw.trim();
   return trimmed ? trimmed.slice(0, 480) : null;
}

export function resolveDefaultCodChargePercent(customConfig: unknown): number | null {
   const raw = cfgRecord(customConfig)[DEFAULT_COD_CHARGE_PERCENT_KEY];
   const n = typeof raw === "number" ? raw : Number(raw);
   return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

export function resolveDefaultParcelWeightKg(customConfig: unknown): number | null {
   const raw = cfgRecord(customConfig)[DEFAULT_PARCEL_WEIGHT_KEY];
   const n = typeof raw === "number" ? raw : Number(raw);
   return Number.isFinite(n) && n >= 0.5 && n <= 10 ? n : null;
}

export function resolveDefaultSendItemDescription(customConfig: unknown): boolean {
   return cfgRecord(customConfig)[DEFAULT_SEND_ITEM_DESCRIPTION_KEY] === true;
}

export type CourierGeneralValidation = { ok: true } | { ok: false; message: string };

/** Validate Phase 3 general courier keys inside a customConfig payload. */
export function validateCourierGeneralConfigInConfig(customConfig: unknown): CourierGeneralValidation {
   const cfg = cfgRecord(customConfig);
   if (COURIER_MODULE_ENABLED_KEY in cfg && typeof cfg[COURIER_MODULE_ENABLED_KEY] !== "boolean") {
      return { ok: false, message: `${COURIER_MODULE_ENABLED_KEY} must be true or false.` };
   }
   if (DEFAULT_COURIER_NOTE_KEY in cfg) {
      const v = cfg[DEFAULT_COURIER_NOTE_KEY];
      if (v !== null && v !== undefined && (typeof v !== "string" || v.length > 480)) {
         return { ok: false, message: `${DEFAULT_COURIER_NOTE_KEY} must be a string of at most 480 characters.` };
      }
   }
   if (DEFAULT_COD_CHARGE_PERCENT_KEY in cfg) {
      const v = cfg[DEFAULT_COD_CHARGE_PERCENT_KEY];
      if (v !== null && v !== undefined && v !== "") {
         const n = Number(v);
         if (!Number.isFinite(n) || n < 0 || n > 100) {
            return { ok: false, message: `${DEFAULT_COD_CHARGE_PERCENT_KEY} must be between 0 and 100.` };
         }
      }
   }
   if (DEFAULT_SEND_ITEM_DESCRIPTION_KEY in cfg && typeof cfg[DEFAULT_SEND_ITEM_DESCRIPTION_KEY] !== "boolean") {
      return { ok: false, message: `${DEFAULT_SEND_ITEM_DESCRIPTION_KEY} must be true or false.` };
   }
   if (DEFAULT_PARCEL_WEIGHT_KEY in cfg) {
      const v = cfg[DEFAULT_PARCEL_WEIGHT_KEY];
      if (v !== null && v !== undefined && v !== "") {
         const n = Number(v);
         if (!Number.isFinite(n) || n < 0.5 || n > 10) {
            return { ok: false, message: `${DEFAULT_PARCEL_WEIGHT_KEY} must be between 0.5 and 10 kg.` };
         }
      }
   }
   return { ok: true };
}

/** Batch E: warehouse pickup display — only fields the Warehouse
 * model actually stores. District/city/area/postcode/contact are
 * NOT stored; they are reported missing, never invented. */
export interface WarehousePickupView {
   id: string; name: string; code: string | null;
   address: string | null; phone: string | null; isDefault: boolean;
   missingPickupFields: string[];
}
export function warehousePickupView(w: any): WarehousePickupView {
   const str = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : null;
   return {
      id: String(w?.id ?? ""), name: str(w?.name) ?? "—",
      code: str(w?.code) ?? str(w?.customId), address: str(w?.address),
      phone: str(w?.phone), isDefault: w?.isDefault === true,
      missingPickupFields: ["Contact person", "District", "City", "Area", "Postcode"],
   };
}
export interface EligibleCourierProvider { adapterId: string; name: string }
/**
 * Active-provider display rule for quote/tracking sections:
 * a provider must be added (a CourierProvider row exists),
 * enabled/active, API-integrated, and configured according to
 * the existing effective-configuration status. Historical
 * shipment/activity records are unaffected — this only gates
 * which providers are presented as currently eligible.
 */
export function eligibleActiveConfiguredProviders(
   addedProviders: readonly { name?: string | null; displayName?: string | null; adapterId?: string | null; integrationType?: string | null; isActive?: boolean | null }[],
   configurationStatus: readonly { provider: string; configured: boolean }[],
): EligibleCourierProvider[] {
   const configured = new Set(configurationStatus.filter((x) => x.configured).map((x) => x.provider));
   const seen = new Set<string>();
   const eligible: EligibleCourierProvider[] = [];
   for (const provider of addedProviders) {
      const adapterId = provider.adapterId ?? "";
      if (!adapterId || seen.has(adapterId)) continue;
      if (provider.integrationType !== "API" || provider.isActive !== true) continue;
      if (!configured.has(adapterId)) continue;
      seen.add(adapterId);
      eligible.push({ adapterId, name: provider.displayName || provider.name || adapterId });
   }
   return eligible;
}

/**
 * Delete is offered only for a genuinely unconfigured provider:
 * an API provider whose effective configuration is incomplete,
 * or an assignment-only provider with nothing to configure.
 * Unknown configuration status (status not loaded) never shows
 * Delete, so a configured provider cannot be removed by mistake.
 */
export function canDeleteUnconfiguredProvider(
   provider: { adapterId?: string | null; integrationType?: string | null },
   configurationStatus: readonly { provider: string; configured: boolean }[] | null | undefined,
): boolean {
   if (!configurationStatus) return false;
   if (provider.integrationType !== "API" || !provider.adapterId) return true;
   return !configurationStatus.some(
      (x) => x.provider === provider.adapterId && x.configured,
   );
}

/** Provider charge-quote capability from metadata labels.
 * Unavailable is explicit — never a zero charge. When
 * `eligible` is supplied only those providers are returned. */
export function providerChargeQuoteView(eligible?: readonly EligibleCourierProvider[]): { adapterId: string; name: string; chargeQuote: "supported" | "unavailable" }[] {
   const names = eligible ? new Map(eligible.map((x) => [x.adapterId, x.name])) : null;
   return Object.entries(API_PROVIDER_CAPABILITY_LABELS)
      .filter(([adapterId]) => !names || names.has(adapterId))
      .map(([adapterId, labels]) => ({
         adapterId, name: names?.get(adapterId) ?? adapterId,
         chargeQuote: labels.includes("Charge quote") ? "supported" as const : "unavailable" as const,
      }));
}

/** Batch F tracking view — mirrors SYNC_CHANNELS in
 * src/lib/courier/syncHealth.ts (drift-tested). Polling-only is
 * partial sync support; Taratari tracking is unsupported.
 * ETA is unavailable for every provider — never fabricated. */
export interface ProviderTrackingView {
   adapterId: string;
   name: string;
   tracking: "supported" | "unsupported";
   sync: "webhook+polling" | "polling-only" | "unsupported";
   eta: "unavailable";
}
const TRACKING_CHANNELS: Record<string, { tracking: boolean; webhook: boolean; polling: boolean }> = {
   steadfast: { tracking: true, webhook: true, polling: true },
   pathao: { tracking: true, webhook: false, polling: true },
   redx: { tracking: true, webhook: true, polling: true },
   ecourier: { tracking: true, webhook: false, polling: true },
   taratari: { tracking: false, webhook: false, polling: false },
};
export function providerTrackingView(eligible?: readonly EligibleCourierProvider[]): ProviderTrackingView[] {
   const names = eligible ? new Map(eligible.map((x) => [x.adapterId, x.name])) : null;
   return Object.entries(TRACKING_CHANNELS)
      .filter(([adapterId]) => !names || names.has(adapterId))
      .map(([adapterId, c]) => ({
      adapterId, name: names?.get(adapterId) ?? adapterId,
      tracking: c.tracking ? "supported" as const : "unsupported" as const,
      sync: c.webhook && c.polling ? "webhook+polling" as const
         : c.polling ? "polling-only" as const : "unsupported" as const,
      eta: "unavailable" as const,
   }));
}

/** Courier notification events (Deferred Batch 2): real
 * producers exist for booking outcomes, persisted shipment
 * transitions and connection-test failures. Preferences live
 * in Notifications & System under the registry keys and
 * default OFF (opt-in) — shown here read-only, never
 * duplicated as toggles. */
export const COURIER_RELATED_NOTIFICATION_EVENTS = [
   { key: "courier.booked", label: "Courier Booking Confirmed" },
   { key: "courier.booking_failed", label: "Courier Booking Failed" },
   { key: "courier.booking_ambiguous", label: "Courier Booking Needs Reconciliation" },
   { key: "courier.delivered", label: "Shipment Delivered" },
   { key: "courier.returned", label: "Shipment Returned" },
   { key: "courier.cancelled", label: "Shipment Cancelled" },
   { key: "courier.exception", label: "Shipment Exception" },
   { key: "courier.connection_failed", label: "Courier Connection Test Failed" },
] as const;
export function courierNotificationView(
   resolvedEvents: Record<string, { toast?: boolean; browser?: boolean }> | null | undefined,
): { key: string; label: string; toastEnabled: boolean; browserEnabled: boolean }[] {
   return COURIER_RELATED_NOTIFICATION_EVENTS.map(({ key, label }) => {
      const pref = resolvedEvents?.[key];
      return {
         key, label,
         // Courier events default OFF until explicitly enabled.
         toastEnabled: pref?.toast === true,
         browserEnabled: pref?.browser === true,
      };
   });
}
