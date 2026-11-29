/**
 * Employee ranking accumulation (Reports → Employees tab).
 *
 * Extracted from the reports route so the ranking semantics
 * are unit-testable. The semantics are APPROVED and must not
 * drift (see the Custom Order Status clarifications):
 *
 *  - ordersHandled counts EVERY status group;
 *  - completedSales and revenue accrue ONLY from COMPLETED
 *    and DELIVERED groups;
 *  - cancelledCount accrues ONLY from CANCELLED and FAILED.
 *
 * A custom order status therefore counts as a handled order
 * and contributes nothing else — no completed sale, no
 * revenue, no cancellation.
 */

export interface EmployeeOrderStats {
   ordersHandled: number;
   completedSales: number;
   cancelledCount: number;
   revenue: number;
}

export interface EmployeeStatusGroup {
   employeeId: string | null;
   status: string;
   count: number;
   totalSum: number;
}

export function emptyEmployeeOrderStats(): EmployeeOrderStats {
   return {
      ordersHandled: 0,
      completedSales: 0,
      cancelledCount: 0,
      revenue: 0,
   };
}

export function accumulateEmployeeOrderStats(
   groups: readonly EmployeeStatusGroup[],
): Map<string, EmployeeOrderStats> {
   const byEmployee = new Map<string, EmployeeOrderStats>();
   for (const group of groups) {
      if (!group.employeeId) continue;
      const stats =
         byEmployee.get(group.employeeId) ?? emptyEmployeeOrderStats();
      const count = Number(group.count || 0);
      stats.ordersHandled += count;
      if (group.status === "COMPLETED" || group.status === "DELIVERED") {
         stats.completedSales += count;
         stats.revenue += Number(group.totalSum || 0);
      }
      if (group.status === "CANCELLED" || group.status === "FAILED") {
         stats.cancelledCount += count;
      }
      byEmployee.set(group.employeeId, stats);
   }
   return byEmployee;
}
