/**
 * Smart courier assignment (Phase 6) — rule-based, separate
 * from booking. Assignment only writes Order.courier (name) +
 * courierProvider; it NEVER books and NEVER touches
 * Order.status. Default OFF via automation config.
 */
import { prisma } from "@src/lib/prisma";
import { logAudit, type AuditActor } from "@src/lib/audit";
import type { CourierProviderId } from "./config";
import { COURIER_CAPABILITY_DECLARATIONS } from "./capabilities";
import { CourierError } from "./errors";
import type { AssignmentRule, CourierAutomationConfig } from "./automationConfig";
import { isTerminalShipment } from "./shipmentState";

export const PROVIDER_LABELS: Record<CourierProviderId, string> = {
   steadfast: "Steadfast", pathao: "Pathao", redx: "REDX",
   ecourier: "eCourier", taratari: "Taratari Express",
};

export interface AssignmentContext {
   destination?: string;
   weightKg?: number | null;
   codAmount?: number | null;
}

export function matchAssignmentRule(
   rules: AssignmentRule[],
   ctx: AssignmentContext,
   eligible: CourierProviderId[],
): { rule: AssignmentRule; provider: CourierProviderId } | null {
   for (const rule of rules) {
      if (rule.destinationContains) {
         const dest = (ctx.destination ?? "").toLowerCase();
         if (!dest.includes(rule.destinationContains.toLowerCase())) continue;
      }
      if (rule.minWeightKg !== undefined && (ctx.weightKg ?? 0) < rule.minWeightKg) continue;
      if (rule.maxWeightKg !== undefined && (ctx.weightKg ?? Infinity) > rule.maxWeightKg) continue;
      if (rule.minCod !== undefined && (ctx.codAmount ?? 0) < rule.minCod) continue;
      if (rule.maxCod !== undefined && (ctx.codAmount ?? Infinity) > rule.maxCod) continue;
      const provider = rule.providers.find(
         (p) => eligible.includes(p) && COURIER_CAPABILITY_DECLARATIONS[p].createBooking,
      );
      if (provider) return { rule, provider };
   }
   return null;
}

export async function assignCourierToOrder(
   input: {
      orderId: string;
      provider: CourierProviderId;
      reason: string;
      actor: AuditActor;
      /** Staff override of an automatic recommendation. */
      override?: boolean;
      config: CourierAutomationConfig;
      eligible: CourierProviderId[];
   },
   deps: { db?: any } = {},
): Promise<{ assigned: boolean; duplicate: boolean; provider: CourierProviderId; reason: string }> {
   const db = deps.db ?? prisma;
   if (!input.config.assignmentEnabled && !input.override)
      throw new CourierError("COURIER_AUTOMATION_DISABLED", "Automatic courier assignment is disabled.", "unknown", false);
   if (!input.eligible.includes(input.provider) || !COURIER_CAPABILITY_DECLARATIONS[input.provider].createBooking)
      throw new CourierError("COURIER_PROVIDER_INELIGIBLE", "Provider is not eligible for assignment.", "unknown", false);
   const label = PROVIDER_LABELS[input.provider];
   return db.$transaction(async (tx: any) => {
      const order = await tx.order.findUnique({ where: { id: input.orderId } });
      if (!order || order.isDeleted)
         throw new CourierError("COURIER_ORDER_NOT_FOUND", "Order not found.", "unknown", false);
      const shipments = await tx.courierShipment.findMany({ where: { orderId: input.orderId } });
      if (shipments.some((s: any) => !isTerminalShipment(s.bookingState, s.shipmentState)))
         throw new CourierError("COURIER_ALREADY_ACTIVE", "Order already has an active shipment; assignment cannot change it.", "unknown", false);
      if (order.courier === label && order.courierProvider === input.provider)
         return { assigned: false, duplicate: true, provider: input.provider, reason: input.reason };
      // CAS on the courier value we read: concurrent assignment
      // loses instead of silently overwriting.
      const { count } = await tx.order.updateMany({
         where: { id: input.orderId, courier: order.courier ?? null },
         data: { courier: label, courierProvider: input.provider },
      });
      if (count === 0)
         throw new CourierError("COURIER_STATE_CONFLICT", "Order courier changed concurrently; re-read and retry.", "unknown", false);
      await logAudit(tx, {
         actor: input.actor, action: "UPDATE", entityType: "ORDER",
         entityId: input.orderId, entityCustomId: order.orderId ?? null,
         summary: `${input.override ? "Staff override" : "Automatic"} courier assignment: ${label}. ${input.reason}`.slice(0, 500),
         changes: { provider: input.provider, operation: input.override ? "assignment_override" : "assignment_auto", reason: input.reason.slice(0, 300) },
      });
      return { assigned: true, duplicate: false, provider: input.provider, reason: input.reason };
   });
}
