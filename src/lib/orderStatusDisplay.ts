/**
 * Phase 2 — Order Display & Global Sorting Settings.
 *
 * ONE central source for how order statuses are ORDERED and
 * where they are VISIBLE, plus the Order List's default status
 * filter and table column layout. Every status selector in the
 * app resolves through here — no page keeps its own ordering
 * logic. Configuration lives in StoreSetting.customConfig
 * (business-wide, the existing settings architecture):
 *
 *   orderStatusOrder:        string[]  — enum values, admin order
 *   orderStatusHidden:       { create?: string[], filter?: string[] }
 *   orderListDefaultStatuses: string[] — enum values
 *   orderTableColumns:       { order?: string[], hidden?: string[] }
 *
 * Statuses are the registry keys (see orderStatus.ts for the
 * 10 system statuses and orderStatusRegistry.ts for the full
 * registry): every resolver accepts an optional `defs` list —
 * the effective OrderStatusDef registry — and treats its keys
 * as the known universe, with registry labels for customs.
 * Without `defs`, behaviour is exactly the original enum-only
 * behaviour: "a new status appears" means a value exists in
 * the canonical list that the saved order does not mention
 * yet — it is appended at the end in canonical order, and the
 * saved order is otherwise preserved. Unknown strings in the
 * saved config are ignored.
 *
 * Visibility is PER LOCATION and only ever affects SELECTORS:
 *   - "create": Order Create / Edit / Quick Edit status pickers.
 *   - "filter": Order List tabs + filter modal, Customers filter.
 * Status-CHANGE menus (list row menu, bulk status) and every
 * status DISPLAY (chips, details, history) always show every
 * status — a hidden status must never strand an order or hide
 * its historical record.
 */

import { ORDER_STATUSES, type OrderStatusValue } from "@src/lib/orderStatus";
import type { OrderStatusDef } from "@src/lib/orderStatusRegistry";

export const ORDER_STATUS_ORDER_KEY = "orderStatusOrder";
export const ORDER_STATUS_HIDDEN_KEY = "orderStatusHidden";
export const ORDER_LIST_DEFAULT_STATUSES_KEY = "orderListDefaultStatuses";
export const ORDER_TABLE_COLUMNS_KEY = "orderTableColumns";

/** Enum → the Title-Case label the UI has always used. */
export const ORDER_STATUS_LABELS: Record<OrderStatusValue, string> = {
   PENDING: "Pending",
   CONFIRMED: "Confirmed",
   PROCESSING: "Processing",
   SHIPPED: "Shipped",
   OUT_FOR_DELIVERY: "Out for Delivery",
   DELIVERED: "Delivered",
   COMPLETED: "Completed",
   HOLD: "Hold",
   CANCELLED: "Cancelled",
   FAILED: "Failed",
};

export type StatusSelectorLocation = "create" | "filter" | "change";

const KNOWN: ReadonlySet<string> = new Set(ORDER_STATUSES);

/**
 * The known status universe for a resolver call: the registry
 * keys in registry order when defs are supplied (system keys
 * always included, canonical order breaking any omission),
 * else exactly the 10 system statuses.
 */
function universeKeys(defs?: readonly OrderStatusDef[]): string[] {
   if (!defs || defs.length === 0) return [...ORDER_STATUSES];
   const keys: string[] = [];
   for (const d of defs) {
      const k = typeof d?.key === "string" ? d.key.toUpperCase() : "";
      if (k && !keys.includes(k)) keys.push(k);
   }
   for (const sys of ORDER_STATUSES) {
      if (!keys.includes(sys)) keys.push(sys);
   }
   return keys;
}

/** Display label for a universe key: canonical for systems, registry label for customs, the key itself as a last resort. */
function labelForKey(key: string, defs?: readonly OrderStatusDef[]): string {
   if (KNOWN.has(key)) return ORDER_STATUS_LABELS[key as OrderStatusValue];
   const def = defs?.find((d) => d.key.toUpperCase() === key);
   return def?.label ?? key;
}

function knownInUniverse(value: unknown, universe: readonly string[]): string[] {
   if (!Array.isArray(value)) return [];
   const set = new Set(universe);
   const out: string[] = [];
   for (const v of value) {
      if (typeof v === "string" && set.has(v) && !out.includes(v)) out.push(v);
   }
   return out;
}

function asConfigObject(customConfig: unknown): Record<string, unknown> {
   return customConfig &&
      typeof customConfig === "object" &&
      !Array.isArray(customConfig)
      ? (customConfig as Record<string, unknown>)
      : {};
}


/**
 * The effective global status order: the saved order first
 * (known values only), then any canonical status the saved order
 * does not mention, in canonical order. With no saved order this
 * is exactly ORDER_STATUSES.
 */
export function resolveOrderStatusOrder(
   customConfig: unknown,
   defs?: readonly OrderStatusDef[],
): string[] {
   const cfg = asConfigObject(customConfig);
   const universe = universeKeys(defs);
   const saved = knownInUniverse(cfg[ORDER_STATUS_ORDER_KEY], universe);
   const missing = universe.filter((s) => !saved.includes(s));
   return [...saved, ...missing];
}

/** Statuses hidden from one selector location (never from displays or change menus). */
export function resolveHiddenStatuses(
   customConfig: unknown,
   location: "create" | "filter",
   defs?: readonly OrderStatusDef[],
): ReadonlySet<string> {
   const cfg = asConfigObject(customConfig);
   const hidden = asConfigObject(cfg[ORDER_STATUS_HIDDEN_KEY]);
   return new Set(knownInUniverse(hidden[location], universeKeys(defs)));
}

export interface StatusOption {
   value: string;
   label: string;
}

/**
 * Ordered { value, label } options for a selector location.
 * "change" (status-change menus) is never filtered — see the
 * module comment. An order's CURRENT status should additionally
 * be merged back in by edit forms when it is hidden for "create",
 * so an existing order can always be re-saved unchanged.
 */
export function statusOptionsFor(
   location: StatusSelectorLocation,
   customConfig: unknown,
   defs?: readonly OrderStatusDef[],
): StatusOption[] {
   const hidden =
      location === "change"
         ? new Set<string>()
         : resolveHiddenStatuses(customConfig, location, defs);
   const activeOnly = location === "create" || location === "change";
   return resolveOrderStatusOrder(customConfig, defs)
      .filter((s) => !hidden.has(s))
      .filter((s) => {
         // Custom Order Status: an INACTIVE custom status is
         // never offered for new assignments (create pickers
         // and status-change menus). It stays visible in
         // "filter" (orders already in it must stay findable)
         // and in every display; an order already IN it keeps
         // it via withCurrentStatus / the API's same-status
         // allowance. System statuses are always active.
         if (!activeOnly || !defs) return true;
         const def = defs.find((d) => d.key.toUpperCase() === s);
         return !def || def.isSystem || def.isActive;
      })
      .map((s) => ({ value: s, label: labelForKey(s, defs) }));
}

/** Ordered Title-Case labels for a location (the form most legacy selectors use). */
export function statusLabelsFor(
   location: StatusSelectorLocation,
   customConfig: unknown,
   defs?: readonly OrderStatusDef[],
): string[] {
   return statusOptionsFor(location, customConfig, defs).map((o) => o.label);
}

/**
 * Ensure an order's CURRENT status label is present in a picker
 * list even when that status is hidden for the location — an
 * existing order must always be re-savable unchanged. Appends
 * the current label at the end when missing.
 */
export function withCurrentStatus(labels: string[], current: unknown): string[] {
   if (typeof current !== "string" || !current) return labels;
   return labels.includes(current) ? labels : [...labels, current];
}

/** Sort Title-Case labels by the configured global order (unknown labels keep their relative order, last). */
export function sortStatusLabels(
   labels: string[],
   customConfig: unknown,
   defs?: readonly OrderStatusDef[],
): string[] {
   const order = resolveOrderStatusOrder(customConfig, defs);
   const rank = new Map<string, number>();
   order.forEach((s, i) => rank.set(labelForKey(s, defs), i));
   return [...labels].sort(
      (a, b) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER),
   );
}

/** The Order List's configured default status filter (empty = show All). */
export function resolveOrderListDefaultStatuses(
   customConfig: unknown,
   defs?: readonly OrderStatusDef[],
): string[] {
   const cfg = asConfigObject(customConfig);
   return knownInUniverse(
      cfg[ORDER_LIST_DEFAULT_STATUSES_KEY],
      universeKeys(defs),
   );
}

/**
 * The Order List table's configurable columns, in their default
 * order. The actions column ("@actions") is deliberately absent:
 * it is required and always renders last. Shared by the table
 * (which applies the layout) and Settings (which edits it) so
 * the two can never drift.
 */
export const ORDER_TABLE_CONFIGURABLE_FIELDS: Array<{ field: string; label: string }> = [
   { field: "orderId", label: "ID" },
   { field: "note", label: "Note" },
   { field: "customer", label: "Customer" },
   { field: "address", label: "Address" },
   { field: "date", label: "Date" },
   { field: "orderSource", label: "Source" },
   { field: "subtotal", label: "Subtotal" },
   { field: "courier", label: "Courier" },
   { field: "status", label: "Status" },
];

export interface OrderTableColumnsConfig {
   /** Configurable fields in display order (defaults first). */
   order: string[];
   /** Fields configured hidden. */
   hidden: string[];
}

/**
 * Resolve the Order List column layout against the table's full
 * configurable field list: saved order first, unmentioned fields
 * appended in their default order; hidden = saved hidden list
 * intersected with the known fields. The actions column is not
 * part of the configurable set and is always rendered last by
 * the table itself.
 */
export function resolveOrderTableColumns(
   customConfig: unknown,
   allFields: string[],
): OrderTableColumnsConfig {
   const cfg = asConfigObject(customConfig);
   const saved = asConfigObject(cfg[ORDER_TABLE_COLUMNS_KEY]);
   const savedOrder = Array.isArray(saved.order)
      ? saved.order.filter(
           (f): f is string => typeof f === "string" && allFields.includes(f),
        )
      : [];
   const order = [
      ...savedOrder,
      ...allFields.filter((f) => !savedOrder.includes(f)),
   ];
   const hidden = Array.isArray(saved.hidden)
      ? saved.hidden.filter(
           (f): f is string => typeof f === "string" && allFields.includes(f),
        )
      : [];
   return { order, hidden };
}

// ── Phase 3: Order Creation Defaults ─────────────────────────────────
//
//   orderCreateDefaultProductId: string  — Product.id
//   orderCreateDefaultSource:     string  — an Order Source label
//   orderCreateDefaultStatus:     string  — an OrderStatus enum value
//
// Applied ONCE when a NEW Order Create form initialises (never on
// edit, never over a restorable draft, never re-applied after the
// employee changes anything). The status default respects the
// Phase 2 create-location visibility: a configured status that is
// hidden from create pickers falls back to Pending when visible,
// else to the first create-visible status.

export const ORDER_CREATE_DEFAULT_PRODUCT_ID_KEY = "orderCreateDefaultProductId";
export const ORDER_CREATE_DEFAULT_SOURCE_KEY = "orderCreateDefaultSource";
export const ORDER_CREATE_DEFAULT_STATUS_KEY = "orderCreateDefaultStatus";

export interface OrderCreateDefaults {
   productId: string | null;
   source: string | null;
   status: string | null;
}

export function resolveOrderCreateDefaults(
   customConfig: unknown,
   defs?: readonly OrderStatusDef[],
): OrderCreateDefaults {
   const cfg = asConfigObject(customConfig);
   const productId = cfg[ORDER_CREATE_DEFAULT_PRODUCT_ID_KEY];
   const source = cfg[ORDER_CREATE_DEFAULT_SOURCE_KEY];
   const status = cfg[ORDER_CREATE_DEFAULT_STATUS_KEY];
   const universe = new Set(universeKeys(defs));
   return {
      productId:
         typeof productId === "string" && productId.trim() !== "" ? productId : null,
      source: typeof source === "string" && source.trim() !== "" ? source : null,
      status:
         typeof status === "string" && universe.has(status) ? status : null,
   };
}

/**
 * The status a new order should start with, or null when no
 * default is configured (the form's built-in default stands).
 * A configured-but-create-hidden status falls back safely:
 * Pending when create-visible, else the first create-visible
 * status, else Pending.
 */
export function resolveOrderCreateDefaultStatus(
   customConfig: unknown,
   defs?: readonly OrderStatusDef[],
): string | null {
   const configured = resolveOrderCreateDefaults(customConfig, defs).status;
   if (!configured) return null;
   const visible = statusOptionsFor("create", customConfig, defs).map((o) => o.value);
   if (visible.includes(configured)) return configured;
   if (visible.includes("PENDING")) return "PENDING";
   return visible[0] ?? "PENDING";
}

/**
 * Settings-PUT validation for the Phase 3 keys, mirroring the
 * decreaseStockOn validator's contract: unset keys are valid;
 * a present status must be a known OrderStatus; product/source
 * must be strings when present.
 */
export function validateOrderCreateDefaultsInConfig(
   customConfig: unknown,
   defs?: readonly OrderStatusDef[],
):
   | { ok: true }
   | { ok: false; message: string } {
   if (
      !customConfig ||
      typeof customConfig !== "object" ||
      Array.isArray(customConfig)
   ) {
      return { ok: true };
   }
   const cfg = customConfig as Record<string, unknown>;
   const status = cfg[ORDER_CREATE_DEFAULT_STATUS_KEY];
   const universe = new Set(universeKeys(defs));
   if (
      status !== undefined &&
      status !== null &&
      status !== "" &&
      (typeof status !== "string" || !universe.has(status))
   ) {
      return {
         ok: false,
         message: `${ORDER_CREATE_DEFAULT_STATUS_KEY} must be one of: ${[...universe].join(", ")}.`,
      };
   }
   for (const key of [ORDER_CREATE_DEFAULT_PRODUCT_ID_KEY, ORDER_CREATE_DEFAULT_SOURCE_KEY]) {
      const v = cfg[key];
      if (v !== undefined && v !== null && typeof v !== "string") {
         return { ok: false, message: `${key} must be a string.` };
      }
   }
   return { ok: true };
}

/** Apply a resolved column layout to a columns array (keeps non-configurable columns, e.g. actions, pinned at the end in their original relative order). */
export function applyColumnLayout<T extends { field: string }>(
   columns: T[],
   layout: OrderTableColumnsConfig,
): T[] {
   const configurable = new Set(layout.order);
   const hidden = new Set(layout.hidden);
   const byField = new Map(columns.map((c) => [c.field, c]));
   const ordered: T[] = [];
   for (const field of layout.order) {
      const col = byField.get(field);
      if (col && !hidden.has(field)) ordered.push(col);
   }
   for (const col of columns) {
      if (!configurable.has(col.field)) ordered.push(col);
   }
   return ordered;
}
