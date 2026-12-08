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
 * API providers (Steadfast, Pathao) are offered as API options
 * ONLY when their credentials are configured (the server
 * decides; see GET /api/courier/options). Their canonical
 * labels are exactly "Steadfast" and "Pathao" — the strings
 * written to Order.courier. Manual couriers are name-only
 * workflows; RedX, Paperfly, Sundarban and E-Courier are NOT
 * live integrations and are never presented as such.
 *
 * Assignment dialogs are free-text (freeSolo), so these lists
 * are a convenience, never a restriction: custom manual names
 * stay supported. Historical Order.courier values (e.g. the
 * legacy Quick Edit string "Steadfast Courier") are never
 * normalised or rewritten by anything here.
 */
export const API_COURIER_NAMES = ["Steadfast", "Pathao"] as const;

// Fallback only, used when the dynamic provider table is
// unavailable; active providers normally come from the database.
export const MANUAL_COURIER_NAMES = [
   "RedX", "E-Courier", "Paperfly", "CarryBee", "Delivery Tiger",
   "Sundarban", "SA Paribahan", "Janani Express", "Karatoa Courier", "PandaGo",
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
      (name) => !(API_COURIER_NAMES as readonly string[]).includes(name),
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
