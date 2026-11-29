import { describe, it, expect } from "vitest";
import { ORDER_STATUSES } from "@src/lib/orderStatus";
import {
   resolveOrderStatusOrder,
   resolveOrderListDefaultStatuses,
   resolveOrderCreateDefaultStatus,
   statusOptionsFor,
   statusLabelsFor,
   sortStatusLabels,
   validateOrderCreateDefaultsInConfig,
} from "@src/lib/orderStatusDisplay";
import {
   mergeStatusDefs,
   type OrderStatusDef,
} from "@src/lib/orderStatusRegistry";

// Custom Order Status: the display resolvers with a registry.
// Without defs they are enum-only (covered by the original
// order-status-display tests); with defs, custom statuses join
// the universe with their registry labels, and INACTIVE
// customs are excluded from assignment pickers (create/change)
// but never from filters or displays.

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
const DEFS = mergeStatusDefs([CUSTOM_ACTIVE, CUSTOM_INACTIVE]);

describe("resolveOrderStatusOrder with defs", () => {
   it("appends customs after the systems in registry order", () => {
      expect(resolveOrderStatusOrder(null, DEFS)).toEqual([
         ...ORDER_STATUSES,
         "QUALITY_CHECK",
         "ON_HOLD_REVIEW",
      ]);
   });

   it("honours a saved order that includes custom keys", () => {
      const cfg = { orderStatusOrder: ["QUALITY_CHECK", "PENDING"] };
      const order = resolveOrderStatusOrder(cfg, DEFS);
      expect(order.slice(0, 2)).toEqual(["QUALITY_CHECK", "PENDING"]);
      expect(order).toHaveLength(12);
   });

   it("still drops custom keys when no defs are supplied", () => {
      const cfg = { orderStatusOrder: ["QUALITY_CHECK", "PENDING"] };
      expect(resolveOrderStatusOrder(cfg)).toEqual([...ORDER_STATUSES]);
   });
});

describe("statusOptionsFor with defs", () => {
   it("create and change exclude the inactive custom but include the active one, with registry labels", () => {
      for (const loc of ["create", "change"] as const) {
         const values = statusOptionsFor(loc, null, DEFS).map((o) => o.value);
         expect(values).toContain("QUALITY_CHECK");
         expect(values).not.toContain("ON_HOLD_REVIEW");
      }
      const opt = statusOptionsFor("create", null, DEFS).find(
         (o) => o.value === "QUALITY_CHECK",
      );
      expect(opt?.label).toBe("Quality Check");
   });

   it("filter keeps the inactive custom (orders in it stay findable)", () => {
      const values = statusOptionsFor("filter", null, DEFS).map((o) => o.value);
      expect(values).toContain("ON_HOLD_REVIEW");
      expect(statusLabelsFor("filter", null, DEFS)).toContain("On Hold Review");
   });
});

describe("sortStatusLabels with defs", () => {
   it("ranks custom labels by the registry order", () => {
      expect(
         sortStatusLabels(["Quality Check", "Pending"], null, DEFS),
      ).toEqual(["Pending", "Quality Check"]);
   });
});

describe("list defaults and create defaults with defs", () => {
   it("resolveOrderListDefaultStatuses accepts a custom key only with defs", () => {
      const cfg = { orderListDefaultStatuses: ["QUALITY_CHECK"] };
      expect(resolveOrderListDefaultStatuses(cfg, DEFS)).toEqual([
         "QUALITY_CHECK",
      ]);
      expect(resolveOrderListDefaultStatuses(cfg)).toEqual([]);
   });

   it("the settings validator accepts a registered custom default only with defs", () => {
      const cfg = { orderCreateDefaultStatus: "QUALITY_CHECK" };
      expect(validateOrderCreateDefaultsInConfig(cfg, DEFS)).toEqual({
         ok: true,
      });
      expect(validateOrderCreateDefaultsInConfig(cfg).ok).toBe(false);
   });

   it("an inactive custom create-default falls back to PENDING", () => {
      const cfg = { orderCreateDefaultStatus: "ON_HOLD_REVIEW" };
      expect(resolveOrderCreateDefaultStatus(cfg, DEFS)).toBe("PENDING");
   });

   it("an active custom create-default is honoured", () => {
      const cfg = { orderCreateDefaultStatus: "QUALITY_CHECK" };
      expect(resolveOrderCreateDefaultStatus(cfg, DEFS)).toBe("QUALITY_CHECK");
   });
});
