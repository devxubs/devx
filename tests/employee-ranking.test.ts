import { describe, it, expect } from "vitest";
import { accumulateEmployeeOrderStats } from "@src/lib/employeeRanking";

// Reports → Employees ranking semantics (approved; regression
// guard for Custom Order Status): a custom status counts as a
// handled order ONLY — never a completed sale, never revenue,
// never a cancellation. Completed/revenue remain limited to
// COMPLETED and DELIVERED; cancelled to CANCELLED and FAILED.

describe("accumulateEmployeeOrderStats", () => {
   it("accumulates the classic system statuses exactly as before", () => {
      const map = accumulateEmployeeOrderStats([
         { employeeId: "e1", status: "COMPLETED", count: 3, totalSum: 900 },
         { employeeId: "e1", status: "DELIVERED", count: 2, totalSum: 500 },
         { employeeId: "e1", status: "CANCELLED", count: 1, totalSum: 100 },
         { employeeId: "e1", status: "FAILED", count: 1, totalSum: 50 },
         { employeeId: "e1", status: "PENDING", count: 5, totalSum: 2000 },
      ]);
      expect(map.get("e1")).toEqual({
         ordersHandled: 12,
         completedSales: 5,
         cancelledCount: 2,
         revenue: 1400,
      });
   });

   it("a custom status counts as handled — and nothing else", () => {
      const map = accumulateEmployeeOrderStats([
         { employeeId: "e1", status: "QUALITY_CHECK", count: 4, totalSum: 4000 },
         { employeeId: "e1", status: "COMPLETED", count: 1, totalSum: 300 },
      ]);
      expect(map.get("e1")).toEqual({
         ordersHandled: 5,
         completedSales: 1,
         cancelledCount: 0,
         revenue: 300,
      });
   });

   it("skips groups without an employee and keeps employees separate", () => {
      const map = accumulateEmployeeOrderStats([
         { employeeId: null, status: "COMPLETED", count: 9, totalSum: 9 },
         { employeeId: "e2", status: "DELIVERED", count: 1, totalSum: 10 },
      ]);
      expect(map.size).toBe(1);
      expect(map.get("e2")?.ordersHandled).toBe(1);
      expect(map.get("e1")).toBeUndefined();
   });
});
