/**
 * Server-side notification producers (Global Preferences
 * upgrade, 2026-12-05).
 *
 * One shared helper so every real event source creates its
 * broadcast notification the same way: recorded in the existing
 * Notification model with the event-registry key as the
 * category (src/lib/notificationPrefs.ts), delivered according
 * to the global + per-event preferences by the Header poller.
 *
 * Notifications must never break the operation that produced
 * them — every create is wrapped and failures are swallowed,
 * exactly like the stock engine's low-stock alerts.
 */
import { prisma } from "@src/lib/prisma";

export interface BroadcastNotificationInput {
   title: string;
   message: string;
   /** Event-registry key (e.g. "order.created") or a legacy
    * category string ("Inventory", "Chat", "System"). */
   category: string;
   type?: "info" | "success" | "warning" | "error";
   link?: string | null;
}

export async function createBroadcastNotification(
   input: BroadcastNotificationInput,
): Promise<void> {
   try {
      await prisma.notification.create({
         data: {
            userId: null, // broadcast to all staff
            title: input.title,
            message: input.message,
            category: input.category,
            type: input.type ?? "info",
            link: input.link ?? null,
         },
      });
   } catch {
      // A failed notification never fails the business operation.
   }
}

const ORDER_STATUS_NOTIFICATIONS: Record<
   string,
   { category: string; title: string; verb: string; type: "info" | "success" | "warning" | "error" }
> = {
   CONFIRMED: { category: "order.confirmed", title: "Order confirmed", verb: "was confirmed", type: "info" },
   PROCESSING: { category: "order.processing", title: "Order processing", verb: "moved to Processing", type: "info" },
   SHIPPED: { category: "order.shipped", title: "Order shipped", verb: "was shipped", type: "info" },
   DELIVERED: { category: "order.delivered", title: "Order delivered", verb: "was delivered", type: "success" },
   CANCELLED: { category: "order.cancelled", title: "Order cancelled", verb: "was cancelled", type: "warning" },
};

/**
 * The notification for an order status transition, or null when
 * the transition has no event (same status, or a custom status —
 * custom statuses are lifecycle-neutral by design and never
 * notify). Call only when the status actually changed and the
 * update has succeeded.
 */
export function orderStatusNotification(
   nextStatus: unknown,
   previousStatus: unknown,
): { category: string; title: string; verb: string; type: "info" | "success" | "warning" | "error" } | null {
   if (typeof nextStatus !== "string" || !nextStatus) return null;
   if (nextStatus === previousStatus) return null;
   return ORDER_STATUS_NOTIFICATIONS[nextStatus] ?? null;
}
