import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { ORDER_STATUSES } from "@src/lib/orderStatus";
import { ORDER_STATUS_LABELS } from "@src/lib/orderStatusDisplay";
import {
   SYSTEM_STATUS_DEFS,
   SYSTEM_STATUS_COLORS,
   STATUS_COLOR_PALETTE,
   getSystemStatusDefs,
   resolveStatusDef,
   isSystemStatusKey,
   isKnownStatusKey,
   statusLabelFor,
   statusColorFor,
   statusKeyFromLabel,
   planSystemStatusRegistration,
   isOrderStatusFkError,
   mergeStatusDefs,
   resolveStatusInput,
   validateStatusAssignment,
   isStatusTransitionAllowedWithDefs,
   validateNewStatusLabel,
   validateStatusRename,
   planStatusReorder,
   type OrderStatusDef,
} from "@src/lib/orderStatusRegistry";

// Custom Order Status, Phase A: the registry foundation. The
// 10 system definitions must reproduce the existing enum, its
// canonical labels and the canonical UI colors exactly — and
// the registration script's mirrored table must never drift
// from the library (asserted at the bottom of this file).

const EXPECTED_COLORS: Record<string, string> = {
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

describe("system status definitions", () => {
   it("contains exactly the 10 enum statuses, in canonical order", () => {
      expect(SYSTEM_STATUS_DEFS).toHaveLength(10);
      expect(SYSTEM_STATUS_DEFS.map((d) => d.key)).toEqual([...ORDER_STATUSES]);
      expect(SYSTEM_STATUS_DEFS.map((d) => d.sortOrder)).toEqual([
         0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
      ]);
   });

   it("uses the canonical labels from orderStatusDisplay", () => {
      for (const def of SYSTEM_STATUS_DEFS) {
         expect(def.label).toBe(
            ORDER_STATUS_LABELS[def.key as keyof typeof ORDER_STATUS_LABELS],
         );
      }
   });

   it("uses the canonical colors, all inside the fixed palette", () => {
      for (const def of SYSTEM_STATUS_DEFS) {
         expect(def.color).toBe(EXPECTED_COLORS[def.key]);
         expect(def.color).toBe(SYSTEM_STATUS_COLORS[def.key as keyof typeof SYSTEM_STATUS_COLORS]);
         expect(STATUS_COLOR_PALETTE).toContain(def.color);
      }
   });

   it("marks every system definition protected and active", () => {
      for (const def of SYSTEM_STATUS_DEFS) {
         expect(def.isSystem).toBe(true);
         expect(def.isActive).toBe(true);
      }
   });

   it("getSystemStatusDefs returns sorted copies, not the source rows", () => {
      const copy = getSystemStatusDefs();
      expect(copy.map((d) => d.key)).toEqual([...ORDER_STATUSES]);
      copy[0].label = "MUTATED";
      expect(SYSTEM_STATUS_DEFS[0].label).toBe("Pending");
   });
});

describe("status lookup and fallbacks", () => {
   it("resolves keys case-insensitively", () => {
      expect(resolveStatusDef("PENDING")?.label).toBe("Pending");
      expect(resolveStatusDef("out_for_delivery")?.label).toBe(
         "Out for Delivery",
      );
      expect(resolveStatusDef("  hold ")?.key).toBe("HOLD");
   });

   it("returns undefined for unknown keys", () => {
      expect(resolveStatusDef("READY_FOR_PICKUP")).toBeUndefined();
      expect(resolveStatusDef("")).toBeUndefined();
      expect(resolveStatusDef(null)).toBeUndefined();
   });

   it("label fallback returns the key itself — never hidden, never blank", () => {
      expect(statusLabelFor("PENDING")).toBe("Pending");
      expect(statusLabelFor("READY_FOR_PICKUP")).toBe("READY_FOR_PICKUP");
      expect(statusLabelFor("")).toBe("");
   });

   it("color fallback is 'default' for unknown keys and colorless defs", () => {
      expect(statusColorFor("DELIVERED")).toBe("success");
      expect(statusColorFor("READY_FOR_PICKUP")).toBe("default");
      const colorless: OrderStatusDef[] = [
         {
            key: "QUALITY_CHECK",
            label: "Quality Check",
            sortOrder: 10,
            isSystem: false,
            isActive: true,
            color: null,
         },
      ];
      expect(statusColorFor("QUALITY_CHECK", colorless)).toBe("default");
      expect(statusLabelFor("QUALITY_CHECK", colorless)).toBe("Quality Check");
      expect(isKnownStatusKey("QUALITY_CHECK", colorless)).toBe(true);
   });

   it("system-key checks follow the enum, not the defs list", () => {
      expect(isSystemStatusKey("CANCELLED")).toBe(true);
      expect(isSystemStatusKey("cancelled")).toBe(true);
      expect(isSystemStatusKey("QUALITY_CHECK")).toBe(false);
      expect(isKnownStatusKey("PENDING")).toBe(true);
      expect(isKnownStatusKey("QUALITY_CHECK")).toBe(false);
   });
});

describe("statusKeyFromLabel", () => {
   it("normalizes labels to upper-snake keys", () => {
      expect(statusKeyFromLabel("Ready for Packing")).toBe("READY_FOR_PACKING");
      expect(statusKeyFromLabel("quality-check")).toBe("QUALITY_CHECK");
      expect(statusKeyFromLabel("  Customer  Follow-up ")).toBe(
         "CUSTOMER_FOLLOW_UP",
      );
      expect(statusKeyFromLabel("Out for Delivery")).toBe("OUT_FOR_DELIVERY");
   });

   it("returns empty for unusable labels", () => {
      expect(statusKeyFromLabel("")).toBe("");
      expect(statusKeyFromLabel("!!!")).toBe("");
      expect(statusKeyFromLabel(null)).toBe("");
   });
});

describe("idempotent registration planning (no database)", () => {
   it("plans all 10 when nothing is registered", () => {
      const plan = planSystemStatusRegistration([]);
      expect(plan.map((d) => d.key)).toEqual([...ORDER_STATUSES]);
   });

   it("plans nothing when all 10 are already registered", () => {
      expect(planSystemStatusRegistration([...ORDER_STATUSES])).toEqual([]);
   });

   it("plans only the missing ones, in canonical order, case-insensitively", () => {
      const plan = planSystemStatusRegistration(["pending", "HOLD", " failed "]);
      expect(plan.map((d) => d.key)).toEqual([
         "CONFIRMED",
         "PROCESSING",
         "SHIPPED",
         "OUT_FOR_DELIVERY",
         "DELIVERED",
         "COMPLETED",
         "CANCELLED",
      ]);
   });

   it("never plans a key that already exists (no duplicates, no overwrites)", () => {
      const plan = planSystemStatusRegistration(["PENDING"]);
      expect(plan.some((d) => d.key === "PENDING")).toBe(false);
   });
});

describe("isOrderStatusFkError (Push 3 FK failure detection)", () => {
   it("matches a P2003 naming the status constraint", () => {
      expect(
         isOrderStatusFkError({
            code: "P2003",
            meta: { field_name: "Order_status_fkey" },
         }),
      ).toBe(true);
      expect(
         isOrderStatusFkError({
            code: "P2003",
            message:
               "Foreign key constraint violated on the fields: (`status`)",
         }),
      ).toBe(true);
      const err = new Error(
         "Invalid invocation: Foreign key constraint violated on the fields: (`status`)",
      ) as Error & { code?: string };
      err.code = "P2003";
      expect(isOrderStatusFkError(err)).toBe(true);
   });

   it("does NOT match P2003 from other foreign keys on an order", () => {
      expect(
         isOrderStatusFkError({
            code: "P2003",
            meta: { field_name: "Order_customerId_fkey" },
            message:
               "Foreign key constraint violated on the fields: (`customerId`)",
         }),
      ).toBe(false);
      expect(
         isOrderStatusFkError({
            code: "P2003",
            message:
               "Foreign key constraint violated on the fields: (`productId`)",
         }),
      ).toBe(false);
   });

   it("does NOT match other errors, even ones mentioning status", () => {
      expect(isOrderStatusFkError({ code: "P2002", message: "status" })).toBe(
         false,
      );
      expect(isOrderStatusFkError(new Error("status exploded"))).toBe(false);
      expect(isOrderStatusFkError(null)).toBe(false);
      expect(isOrderStatusFkError("P2003")).toBe(false);
      expect(isOrderStatusFkError({})).toBe(false);
   });
});

describe("registration script lockstep", () => {
   const require = createRequire(import.meta.url);
   const script = require("../prisma/register-order-statuses.js") as {
      SYSTEM_STATUS_DEFS: OrderStatusDef[];
      planRegistration: (existingKeys: string[]) => OrderStatusDef[];
   };

   it("the script's definition table is identical to the library's", () => {
      expect(script.SYSTEM_STATUS_DEFS).toEqual(
         SYSTEM_STATUS_DEFS.map((d) => ({ ...d })),
      );
   });

   it("the script's planner agrees with the library's planner", () => {
      for (const existing of [[], [...ORDER_STATUSES], ["PENDING", "HOLD"]]) {
         expect(script.planRegistration(existing).map((d) => d.key)).toEqual(
            planSystemStatusRegistration(existing).map((d) => d.key),
         );
      }
   });
});

// ── Full implementation: effective defs, write validation,
// transitions, and management rules ─────────────────────────

const CUSTOM_ACTIVE: OrderStatusDef = {
   key: "QUALITY_CHECK",
   label: "Quality Check",
   sortOrder: 10,
   isSystem: false,
   isActive: true,
   color: "info",
};
const CUSTOM_INACTIVE: OrderStatusDef = {
   key: "ON_HOLD_REVIEW",
   label: "On Hold Review",
   sortOrder: 11,
   isSystem: false,
   isActive: false,
   color: null,
};
const DEFS: OrderStatusDef[] = mergeStatusDefs([CUSTOM_ACTIVE, CUSTOM_INACTIVE]);

describe("mergeStatusDefs", () => {
   it("empty input yields exactly the 10 system defs in canonical order", () => {
      const merged = mergeStatusDefs([]);
      expect(merged.map((d) => d.key)).toEqual([...ORDER_STATUSES]);
      expect(merged.every((d) => d.isSystem && d.isActive)).toBe(true);
   });

   it("appends custom defs after the systems, ordered by sortOrder", () => {
      expect(DEFS.map((d) => d.key)).toEqual([
         ...ORDER_STATUSES,
         "QUALITY_CHECK",
         "ON_HOLD_REVIEW",
      ]);
   });

   it("a database row wins for label/color but a system key stays protected", () => {
      const merged = mergeStatusDefs([
         { ...CUSTOM_ACTIVE, key: "PENDING", label: "Awaiting", color: "error", isSystem: false },
      ]);
      const pending = merged.find((d) => d.key === "PENDING")!;
      expect(pending.label).toBe("Awaiting");
      expect(pending.color).toBe("error");
      expect(pending.isSystem).toBe(true);
   });
});

describe("resolveStatusInput", () => {
   it("resolves system statuses in every accepted form", () => {
      expect(resolveStatusInput("PENDING", DEFS)).toBe("PENDING");
      expect(resolveStatusInput("Out for Delivery", DEFS)).toBe("OUT_FOR_DELIVERY");
      expect(resolveStatusInput("out_for_delivery", DEFS)).toBe("OUT_FOR_DELIVERY");
   });

   it("resolves custom statuses by key and by label, case-insensitively", () => {
      expect(resolveStatusInput("QUALITY_CHECK", DEFS)).toBe("QUALITY_CHECK");
      expect(resolveStatusInput("quality check", DEFS)).toBe("QUALITY_CHECK");
      expect(resolveStatusInput("Quality Check", DEFS)).toBe("QUALITY_CHECK");
   });

   it("returns null for unknown or non-string input", () => {
      expect(resolveStatusInput("NOPE", DEFS)).toBeNull();
      expect(resolveStatusInput(42, DEFS)).toBeNull();
      expect(resolveStatusInput("", DEFS)).toBeNull();
   });
});

describe("validateStatusAssignment", () => {
   it("allows system statuses and active customs for new orders", () => {
      expect(validateStatusAssignment(null, "PENDING", DEFS)).toEqual({ ok: true, key: "PENDING" });
      expect(validateStatusAssignment(null, "Quality Check", DEFS)).toEqual({ ok: true, key: "QUALITY_CHECK" });
   });

   it("rejects an inactive custom for a new assignment", () => {
      const verdict = validateStatusAssignment(null, "ON_HOLD_REVIEW", DEFS);
      expect(verdict.ok).toBe(false);
      const move = validateStatusAssignment("PENDING", "ON_HOLD_REVIEW", DEFS);
      expect(move.ok).toBe(false);
   });

   it("always allows re-saving an order with its current (inactive) status", () => {
      expect(validateStatusAssignment("ON_HOLD_REVIEW", "ON_HOLD_REVIEW", DEFS)).toEqual({
         ok: true,
         key: "ON_HOLD_REVIEW",
      });
   });

   it("rejects unknown statuses", () => {
      expect(validateStatusAssignment(null, "BOGUS", DEFS).ok).toBe(false);
   });
});

describe("isStatusTransitionAllowedWithDefs", () => {
   it("keeps the system rules unchanged", () => {
      expect(isStatusTransitionAllowedWithDefs("CANCELLED", "PENDING", DEFS)).toBe(false);
      expect(isStatusTransitionAllowedWithDefs("COMPLETED", "PENDING", DEFS)).toBe(false);
      expect(isStatusTransitionAllowedWithDefs("DELIVERED", "PENDING", DEFS)).toBe(false);
      expect(isStatusTransitionAllowedWithDefs("DELIVERED", "COMPLETED", DEFS)).toBe(true);
      expect(isStatusTransitionAllowedWithDefs("PENDING", "CANCELLED", DEFS)).toBe(true);
   });

   it("allows active system statuses to move to an active custom", () => {
      expect(isStatusTransitionAllowedWithDefs("PENDING", "QUALITY_CHECK", DEFS)).toBe(true);
      expect(isStatusTransitionAllowedWithDefs("HOLD", "QUALITY_CHECK", DEFS)).toBe(true);
   });

   it("keeps terminal and delivered locks for custom targets", () => {
      expect(isStatusTransitionAllowedWithDefs("CANCELLED", "QUALITY_CHECK", DEFS)).toBe(false);
      expect(isStatusTransitionAllowedWithDefs("FAILED", "QUALITY_CHECK", DEFS)).toBe(false);
      expect(isStatusTransitionAllowedWithDefs("COMPLETED", "QUALITY_CHECK", DEFS)).toBe(false);
      expect(isStatusTransitionAllowedWithDefs("DELIVERED", "QUALITY_CHECK", DEFS)).toBe(false);
   });

   it("allows a custom status to move to system statuses and other customs", () => {
      expect(isStatusTransitionAllowedWithDefs("QUALITY_CHECK", "DELIVERED", DEFS)).toBe(true);
      expect(isStatusTransitionAllowedWithDefs("QUALITY_CHECK", "CANCELLED", DEFS)).toBe(true);
      expect(isStatusTransitionAllowedWithDefs("QUALITY_CHECK", "QUALITY_CHECK", DEFS)).toBe(true);
      // Leaving an inactive custom is always possible.
      expect(isStatusTransitionAllowedWithDefs("ON_HOLD_REVIEW", "PENDING", DEFS)).toBe(true);
   });

   it("never allows an inactive custom or unknown key as a target", () => {
      expect(isStatusTransitionAllowedWithDefs("PENDING", "ON_HOLD_REVIEW", DEFS)).toBe(false);
      expect(isStatusTransitionAllowedWithDefs("QUALITY_CHECK", "ON_HOLD_REVIEW", DEFS)).toBe(false);
      expect(isStatusTransitionAllowedWithDefs("PENDING", "BOGUS", DEFS)).toBe(false);
   });
});

describe("validateNewStatusLabel", () => {
   it("accepts a fresh label and generates its key once", () => {
      expect(validateNewStatusLabel("Ready for Pickup", DEFS)).toEqual({
         ok: true,
         key: "READY_FOR_PICKUP",
         label: "Ready for Pickup",
      });
   });

   it("rejects reserved system names, duplicates, and unusable labels", () => {
      expect(validateNewStatusLabel("Pending", DEFS).ok).toBe(false);
      expect(validateNewStatusLabel("quality check", DEFS).ok).toBe(false);
      expect(validateNewStatusLabel("Quality Check", DEFS).ok).toBe(false);
      expect(validateNewStatusLabel("x", DEFS).ok).toBe(false);
      expect(validateNewStatusLabel("!!!", DEFS).ok).toBe(false);
      expect(validateNewStatusLabel("", DEFS).ok).toBe(false);
   });
});

describe("validateStatusRename", () => {
   it("renames a custom status, keeping its key", () => {
      expect(validateStatusRename("QUALITY_CHECK", "Quality Review", DEFS)).toEqual({
         ok: true,
         key: "QUALITY_CHECK",
         label: "Quality Review",
      });
   });

   it("protects system statuses and unknown keys", () => {
      expect(validateStatusRename("PENDING", "Awaiting", DEFS).ok).toBe(false);
      expect(validateStatusRename("NOPE", "Whatever", DEFS).ok).toBe(false);
   });

   it("rejects a rename that collides with another status", () => {
      expect(validateStatusRename("QUALITY_CHECK", "Delivered", DEFS).ok).toBe(false);
      expect(validateStatusRename("QUALITY_CHECK", "On Hold Review", DEFS).ok).toBe(false);
   });
});

describe("planStatusReorder", () => {
   it("rewrites sortOrder from an exact permutation", () => {
      const keys = DEFS.map((d) => d.key).reverse();
      const planned = planStatusReorder(DEFS, keys)!;
      expect(planned.map((d) => d.key)).toEqual(keys);
      expect(planned.map((d) => d.sortOrder)).toEqual(keys.map((_, i) => i));
   });

   it("rejects missing, duplicate, or extra keys", () => {
      const keys = DEFS.map((d) => d.key);
      expect(planStatusReorder(DEFS, keys.slice(1))).toBeNull();
      expect(planStatusReorder(DEFS, [...keys.slice(1), keys[1]])).toBeNull();
      expect(planStatusReorder(DEFS, [...keys, "EXTRA"])).toBeNull();
      expect(planStatusReorder(DEFS, "PENDING")).toBeNull();
   });
});
