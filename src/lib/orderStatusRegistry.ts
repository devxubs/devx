import { ORDER_STATUSES, type OrderStatusValue } from "./orderStatus";
import { ORDER_STATUS_LABELS } from "./orderStatusDisplay";

/**
 * Order status registry — Custom Order Status, Phase A
 * (foundation only).
 *
 * This module defines the SHAPE of a status definition and the
 * canonical definitions of the 10 system statuses, mirroring
 * what prisma/register-order-statuses.js writes into the
 * OrderStatusDef table. It is pure and client-safe (no Prisma,
 * no server imports) so server and client resolve labels and
 * colors identically.
 *
 * Phase A wires this into NOTHING: order APIs, reports,
 * dashboards, filters and pickers still use the enum-based
 * vocabulary in orderStatus.ts / orderStatusDisplay.ts exactly
 * as before. Later phases adopt these helpers when Order.status
 * becomes a registry key.
 *
 * Invariants:
 *  - System keys, labels and order come from orderStatus.ts and
 *    orderStatusDisplay.ts — never re-typed here.
 *  - System colors reproduce the fullest existing UI color map
 *    (Order Details header / Customer profile modal, which
 *    agree on every status).
 *  - Unknown keys are NEVER hidden: the label fallback is the
 *    key itself and the color fallback is "default", so a
 *    legacy or not-yet-registered value still displays.
 */

/** The fixed MUI chip color palette a status may use. */
export const STATUS_COLOR_PALETTE = [
   "default",
   "primary",
   "secondary",
   "error",
   "info",
   "success",
   "warning",
] as const;

export type StatusColor = (typeof STATUS_COLOR_PALETTE)[number];

export function isStatusColor(value: unknown): value is StatusColor {
   return (
      typeof value === "string" &&
      (STATUS_COLOR_PALETTE as readonly string[]).includes(value)
   );
}

/**
 * One status definition — the TypeScript twin of the
 * OrderStatusDef Prisma model. `key` is the immutable
 * identifier stored on orders; `label` is display-only and may
 * be renamed without touching any order.
 */
export interface OrderStatusDef {
   key: string;
   label: string;
   sortOrder: number;
   isSystem: boolean;
   isActive: boolean;
   color: StatusColor | null;
}

/** Canonical chip color per system status (see header note). */
export const SYSTEM_STATUS_COLORS: Record<OrderStatusValue, StatusColor> = {
   PENDING: "warning",
   CONFIRMED: "info",
   PROCESSING: "info",
   SHIPPED: "primary",
   OUT_FOR_DELIVERY: "primary",
   DELIVERED: "success",
   COMPLETED: "success",
   HOLD: "default",
   CANCELLED: "error",
   FAILED: "error",
};

/**
 * The 10 system status definitions, in canonical order. These
 * are exactly what the registration script creates; system
 * definitions are protected — management operations in later
 * phases must refuse to rename, recolor, deactivate or delete
 * any def with `isSystem = true`.
 */
export const SYSTEM_STATUS_DEFS: readonly OrderStatusDef[] = ORDER_STATUSES.map(
   (key, index) => ({
      key,
      label: ORDER_STATUS_LABELS[key],
      sortOrder: index,
      isSystem: true,
      isActive: true,
      color: SYSTEM_STATUS_COLORS[key],
   }),
);

/** Sorted deep copy of the system definitions. */
export function getSystemStatusDefs(): OrderStatusDef[] {
   return SYSTEM_STATUS_DEFS.map((def) => ({ ...def })).sort(
      (a, b) => a.sortOrder - b.sortOrder,
   );
}

function normalizeKey(key: unknown): string {
   return typeof key === "string" ? key.trim().toUpperCase() : "";
}

/**
 * Resolve a status key to its definition within `defs`
 * (default: the system definitions). Matching is
 * case-insensitive on the key. Returns undefined for unknown
 * keys — callers decide the fallback (see statusLabelFor /
 * statusColorFor for the never-hide defaults).
 */
export function resolveStatusDef(
   key: unknown,
   defs: readonly OrderStatusDef[] = SYSTEM_STATUS_DEFS,
): OrderStatusDef | undefined {
   const wanted = normalizeKey(key);
   if (!wanted) return undefined;
   return defs.find((def) => def.key.toUpperCase() === wanted);
}

/** True when the key is one of the 10 protected system keys. */
export function isSystemStatusKey(key: unknown): boolean {
   return (ORDER_STATUSES as readonly string[]).includes(normalizeKey(key));
}

/** True when the key resolves to a definition in `defs`. */
export function isKnownStatusKey(
   key: unknown,
   defs: readonly OrderStatusDef[] = SYSTEM_STATUS_DEFS,
): boolean {
   return resolveStatusDef(key, defs) !== undefined;
}

/**
 * Display label for a status key. Unknown keys fall back to
 * the key itself — a status value is never silently hidden or
 * blanked. Empty input returns "".
 */
export function statusLabelFor(
   key: unknown,
   defs: readonly OrderStatusDef[] = SYSTEM_STATUS_DEFS,
): string {
   if (typeof key !== "string" || !key.trim()) return "";
   return resolveStatusDef(key, defs)?.label ?? key;
}

/**
 * Chip color for a status key. Unknown keys and definitions
 * without a color fall back to "default".
 */
export function statusColorFor(
   key: unknown,
   defs: readonly OrderStatusDef[] = SYSTEM_STATUS_DEFS,
): StatusColor {
   return resolveStatusDef(key, defs)?.color ?? "default";
}

/**
 * Generate the immutable key for a status label, using the
 * same normalization family as normalizeOrderStatus
 * (upper-snake). Non-alphanumeric runs collapse to a single
 * underscore. Returns "" when the label contains nothing
 * usable. Used by the creation flow in a later phase; defined
 * here so the rule lives in exactly one place.
 */
export function statusKeyFromLabel(label: unknown): string {
   if (typeof label !== "string") return "";
   return label
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
}

/**
 * True when `err` is the database rejecting a write because
 * Order.status points at a status key that is not registered
 * in OrderStatusDef — i.e. Prisma's P2003 foreign-key error
 * on the Order_status_fkey constraint (Push 3). This happens
 * when a status is deleted/unregistered between the API's
 * validation and the write. Callers map it to a client error
 * (400 on assignment; the future status-management delete
 * endpoint maps its own raced P2003 to 409 with a fresh usage
 * count) instead of an unhandled 500.
 *
 * Deliberately duck-typed (no @prisma/client import) so this
 * module stays client-safe, and deliberately narrow: P2003
 * alone is not enough — orders carry many foreign keys
 * (customer, employee, items…), so the constraint/field must
 * actually mention "status" (constraint name
 * "Order_status_fkey", field `status`).
 */
export function isOrderStatusFkError(err: unknown): boolean {
   if (!err || typeof err !== "object") return false;
   const e = err as {
      code?: unknown;
      meta?: { field_name?: unknown };
      message?: unknown;
   };
   if (e.code !== "P2003") return false;
   const haystack = [e.meta?.field_name, e.message]
      .filter((v): v is string => typeof v === "string")
      .join(" ");
   return /status/i.test(haystack);
}

/**
 * The registration decision, as a pure function so it is
 * testable without a database: given the keys already present
 * in OrderStatusDef, return the system definitions that still
 * need creating. Registration is create-if-missing ONLY — an
 * existing row is never updated by registration, so re-running
 * it can neither duplicate a status nor overwrite data.
 */
export function planSystemStatusRegistration(
   existingKeys: readonly string[],
): OrderStatusDef[] {
   const existing = new Set(existingKeys.map((k) => normalizeKey(k)));
   return getSystemStatusDefs().filter((def) => !existing.has(def.key));
}
