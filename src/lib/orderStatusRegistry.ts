import {
   ORDER_STATUSES,
   isOrderStatusTransitionAllowed,
   normalizeOrderStatus,
   TERMINAL_ORDER_STATUSES,
   type OrderStatusValue,
} from "./orderStatus";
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

// ── Full implementation: effective defs, write validation,
// transitions, and management rules ─────────────────────────────
//
// The functions below power the management API, the order write
// routes and every status selector once custom statuses exist.
// They are pure (defs are passed in) so the rules are unit-
// testable without a database; the server loader lives in
// orderStatusServer.ts.

/**
 * The EFFECTIVE definition list: database rows laid over the
 * built-in system definitions. A system key missing from the
 * database (registration not run yet) falls back to its
 * built-in definition, active — system statuses can never
 * become unavailable because a table is empty. Database rows
 * win for everything they define. Sorted by sortOrder, with
 * the canonical system order breaking ties.
 */
export function mergeStatusDefs(
   dbDefs: readonly OrderStatusDef[] | null | undefined,
): OrderStatusDef[] {
   const byKey = new Map<string, OrderStatusDef>();
   for (const def of SYSTEM_STATUS_DEFS) byKey.set(def.key, { ...def });
   for (const row of dbDefs ?? []) {
      if (!row || typeof row.key !== "string" || !row.key) continue;
      const key = row.key.toUpperCase();
      const base = byKey.get(key);
      byKey.set(key, {
         key,
         label:
            typeof row.label === "string" && row.label
               ? row.label
               : (base?.label ?? row.key),
         sortOrder:
            typeof row.sortOrder === "number"
               ? row.sortOrder
               : (base?.sortOrder ?? 1000),
         // A row claiming a system key stays system (protected);
         // the built-in flag wins over a tampered row.
         isSystem: base ? true : row.isSystem === true,
         isActive:
            typeof row.isActive === "boolean"
               ? row.isActive
               : (base?.isActive ?? true),
         color: isStatusColor(row.color)
            ? row.color
            : (base?.color ?? null),
      });
   }
   const canonical = new Map(ORDER_STATUSES.map((k, i) => [k, i] as const));
   return [...byKey.values()].sort(
      (a, b) =>
         a.sortOrder - b.sortOrder ||
         (canonical.get(a.key as OrderStatusValue) ?? 1000) -
            (canonical.get(b.key as OrderStatusValue) ?? 1000) ||
         a.key.localeCompare(b.key),
   );
}

/**
 * Resolve ANY client-supplied status input to a canonical
 * registry key: a system status via the shared normaliser, a
 * custom key in any case/spacing form, or a custom LABEL
 * (case-insensitive) — the pickers speak labels, exactly as
 * they do for system statuses. Returns null when nothing in
 * the registry matches.
 */
export function resolveStatusInput(
   input: unknown,
   defs: readonly OrderStatusDef[],
): string | null {
   const system = normalizeOrderStatus(input);
   if (system) return system;
   if (typeof input !== "string" || !input.trim()) return null;
   const asKey = statusKeyFromLabel(input);
   if (asKey) {
      const byKey = resolveStatusDef(asKey, defs);
      if (byKey) return byKey.key;
   }
   const wanted = input.trim().toLowerCase();
   const byLabel = defs.find((d) => d.label.trim().toLowerCase() === wanted);
   return byLabel ? byLabel.key : null;
}

export type StatusAssignmentResult =
   | { ok: true; key: string }
   | { ok: false; message: string };

/**
 * Validate assigning `targetInput` to an order whose current
 * status is `currentKey` (null for a new order):
 *  - the target must resolve in the registry;
 *  - an INACTIVE custom status cannot be newly assigned — but
 *    an order already IN that status may always be re-saved
 *    with it (target === current passes);
 *  - system statuses are always assignable.
 */
export function validateStatusAssignment(
   currentKey: string | null,
   targetInput: unknown,
   defs: readonly OrderStatusDef[],
): StatusAssignmentResult {
   const key = resolveStatusInput(targetInput, defs);
   if (!key) {
      return {
         ok: false,
         message:
            "status must be one of the registered order statuses (system statuses or an active custom status).",
      };
   }
   const def = resolveStatusDef(key, defs);
   if (
      def &&
      !def.isSystem &&
      !def.isActive &&
      normalizeKey(currentKey) !== key
   ) {
      return {
         ok: false,
         message: `Status "${def.label}" is inactive and cannot be assigned to new orders.`,
      };
   }
   return { ok: true, key };
}

/**
 * The transition policy WITH custom statuses. System↔system
 * moves delegate to isOrderStatusTransitionAllowed UNCHANGED.
 * Customs are lifecycle-neutral, non-terminal statuses:
 *  - an active system status may move to an active custom;
 *  - a custom may move to any system status (the target's own
 *    semantics then apply — e.g. moving to CANCELLED cancels)
 *    or to another active custom;
 *  - terminal sources (CANCELLED, FAILED, COMPLETED) and
 *    DELIVERED (which may only complete) keep their locks for
 *    custom targets too;
 *  - an inactive custom or an unknown key is never a valid
 *    target; staying in the same status is always allowed.
 */
export function isStatusTransitionAllowedWithDefs(
   from: unknown,
   to: unknown,
   defs: readonly OrderStatusDef[],
): boolean {
   const f = normalizeKey(from);
   const t = normalizeKey(to);
   if (!f || !t) return false;
   if (f === t) return true;
   const toDef = resolveStatusDef(t, defs);
   if (!toDef) return false;
   if (!toDef.isSystem && !toDef.isActive) return false;
   if (isSystemStatusKey(f) && isSystemStatusKey(t)) {
      return isOrderStatusTransitionAllowed(f, t);
   }
   if ((TERMINAL_ORDER_STATUSES as readonly string[]).includes(f))
      return false;
   if (f === "COMPLETED") return false;
   if (f === "DELIVERED") return false; // DELIVERED may only move to COMPLETED (system↔system, above)
   return true;
}

export type NewStatusValidation =
   | { ok: true; key: string; label: string }
   | { ok: false; message: string };

/**
 * Validate a label for a NEW custom status against the
 * registry: length, key generation, reserved system keys, and
 * duplicate key/label collisions (case-insensitive). The key
 * is generated once here and never changes afterwards —
 * renaming a status changes only its label.
 */
export function validateNewStatusLabel(
   label: unknown,
   defs: readonly OrderStatusDef[],
): NewStatusValidation {
   if (typeof label !== "string" || !label.trim()) {
      return { ok: false, message: "A status name is required." };
   }
   const clean = label.trim().replace(/\s+/g, " ");
   if (clean.length < 2 || clean.length > 60) {
      return {
         ok: false,
         message: "Status name must be between 2 and 60 characters.",
      };
   }
   const key = statusKeyFromLabel(clean);
   if (!key) {
      return {
         ok: false,
         message: "Status name must contain at least one letter or number.",
      };
   }
   if (isSystemStatusKey(key)) {
      return {
         ok: false,
         message: `"${clean}" is a system status name and is reserved.`,
      };
   }
   if (resolveStatusDef(key, defs)) {
      return {
         ok: false,
         message: `A status with the key ${key} already exists.`,
      };
   }
   const clash = defs.find(
      (d) => d.label.trim().toLowerCase() === clean.toLowerCase(),
   );
   if (clash) {
      return {
         ok: false,
         message: `A status named "${clash.label}" already exists.`,
      };
   }
   return { ok: true, key, label: clean };
}

/**
 * Validate a RENAME of an existing custom status: the def
 * must exist, must not be a system status, and the new label
 * must not collide with a DIFFERENT status's label or key.
 */
export function validateStatusRename(
   key: unknown,
   label: unknown,
   defs: readonly OrderStatusDef[],
): NewStatusValidation {
   const target = resolveStatusDef(key, defs);
   if (!target) return { ok: false, message: "Status not found." };
   if (target.isSystem) {
      return {
         ok: false,
         message: "System statuses are protected and cannot be renamed.",
      };
   }
   if (typeof label !== "string" || !label.trim()) {
      return { ok: false, message: "A status name is required." };
   }
   const clean = label.trim().replace(/\s+/g, " ");
   if (clean.length < 2 || clean.length > 60) {
      return {
         ok: false,
         message: "Status name must be between 2 and 60 characters.",
      };
   }
   const generated = statusKeyFromLabel(clean);
   if (generated && generated !== target.key && resolveStatusDef(generated, defs)) {
      return {
         ok: false,
         message: `That name belongs to another status (${generated}).`,
      };
   }
   const clash = defs.find(
      (d) =>
         d.key !== target.key &&
         d.label.trim().toLowerCase() === clean.toLowerCase(),
   );
   if (clash) {
      return {
         ok: false,
         message: `A status named "${clash.label}" already exists.`,
      };
   }
   return { ok: true, key: target.key, label: clean };
}

/**
 * Plan a full reorder: `keys` must name every def exactly
 * once. Returns the defs with sortOrder rewritten to the
 * list position, or null when the list is not an exact
 * permutation of the registry keys.
 */
export function planStatusReorder(
   defs: readonly OrderStatusDef[],
   keys: unknown,
): OrderStatusDef[] | null {
   if (!Array.isArray(keys)) return null;
   const wanted = keys.map((k) => normalizeKey(k));
   if (wanted.some((k) => !k)) return null;
   if (new Set(wanted).size !== wanted.length) return null;
   if (wanted.length !== defs.length) return null;
   const byKey = new Map(defs.map((d) => [d.key, d]));
   if (wanted.some((k) => !byKey.has(k))) return null;
   return wanted.map((k, i) => ({ ...byKey.get(k)!, sortOrder: i }));
}
