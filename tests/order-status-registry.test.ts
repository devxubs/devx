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
