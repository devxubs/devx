/**
 * Courier notification producers (Deferred Batch 2) — SERVER ONLY.
 *
 * Events (registry group "Courier", all preferences default
 * OFF): courier.booked, courier.booking_failed,
 * courier.booking_ambiguous, courier.delivered,
 * courier.returned, courier.cancelled, courier.exception,
 * courier.connection_failed.
 *
 * Recipients: the existing broadcast rule (userId null, all
 * staff) — the same rule order/inventory producers use. No
 * customer notifications, no invented recipient policy.
 * Messages carry merchant reference + provider label only —
 * never customer names, phones, addresses or credentials.
 *
 * Producers run ONLY after the shipment transition transaction
 * has committed, and only for the caller that won the CAS
 * transition, so duplicates/replays cannot re-notify. Bulk
 * operations suppress per-item producers and emit one
 * aggregated summary per outcome instead. A notification
 * failure never fails the business operation.
 */
import { prisma } from "@src/lib/prisma";

export type CourierNotificationEvent =
   | "courier.booked"
   | "courier.booking_failed"
   | "courier.booking_ambiguous"
   | "courier.delivered"
   | "courier.returned"
   | "courier.cancelled"
   | "courier.exception"
   | "courier.connection_failed";

const META: Record<
   CourierNotificationEvent,
   { title: string; type: "info" | "success" | "warning" | "error" }
> = {
   "courier.booked": { title: "Courier booking confirmed", type: "success" },
   "courier.booking_failed": { title: "Courier booking failed", type: "error" },
   "courier.booking_ambiguous": { title: "Courier booking needs reconciliation", type: "warning" },
   "courier.delivered": { title: "Shipment delivered", type: "success" },
   "courier.returned": { title: "Shipment returned", type: "warning" },
   "courier.cancelled": { title: "Shipment cancelled", type: "warning" },
   "courier.exception": { title: "Shipment exception", type: "error" },
   "courier.connection_failed": { title: "Courier connection test failed", type: "error" },
};

export interface CourierNotifyInput {
   event: CourierNotificationEvent;
   providerLabel: string;
   merchantRef?: string | null;
   /** Aggregated bulk count; message becomes a summary. */
   count?: number;
}

export type CourierNotifier = (input: CourierNotifyInput) => Promise<void>;

/** Default producer: one broadcast Notification row. The db is
 * injectable so tests capture rows without a database and no
 * real notification is ever sent in tests. */
/**
 * Oscillation guard: exception / connection-failed alerts for
 * the same shipment (or provider) re-notify at most once per
 * cooldown window. A status flapping Exception<->Hold (or a
 * repeatedly failing connection test) must not spam staff.
 * Checked against existing Notification rows; if the lookup is
 * unavailable the notification still sends (fail-open for
 * visibility, never for booking).
 */
export const COURIER_NOTIFY_COOLDOWN_MS = 6 * 60 * 60_000;
const COOLDOWN_EVENTS = new Set(["courier.exception", "courier.connection_failed"]);

export function createCourierNotifier(db: any = prisma): CourierNotifier {
   return async (input) => {
      try {
         if (COOLDOWN_EVENTS.has(input.event) && typeof db?.notification?.findFirst === "function") {
            const marker = input.merchantRef ?? input.providerLabel;
            const recent = await db.notification.findFirst({
               where: {
                  category: input.event,
                  message: { contains: marker },
                  createdAt: { gte: new Date(Date.now() - COURIER_NOTIFY_COOLDOWN_MS) },
               },
               select: { id: true },
            }).catch(() => null);
            if (recent) return;
         }
         const meta = META[input.event];
         const message =
            typeof input.count === "number" && input.count > 1
               ? `${input.count} ${input.providerLabel} shipments: ${meta.title.toLowerCase()}.`
               : input.merchantRef
                 ? `${input.providerLabel} shipment ${input.merchantRef}: ${meta.title.toLowerCase()}.`
                 : `${input.providerLabel}: ${meta.title.toLowerCase()}.`;
         await db.notification.create({
            data: {
               userId: null,
               title: meta.title,
               message,
               category: input.event,
               type: meta.type,
               link: "/admin/settings?tab=courier",
            },
         });
      } catch {
         // Notifications never break courier operations.
      }
   };
}

export const notifyCourierEvent: CourierNotifier = createCourierNotifier();

/** Shipment-state → notification event, or null when the
 * transition is not notifiable (Pending/In Courier/Hold and
 * every non-applied observation stay silent). */
export function courierEventForShipmentState(
   next: string | null | undefined,
   previous: string | null | undefined,
): CourierNotificationEvent | null {
   if (!next || next === previous) return null;
   if (next === "Delivered") return "courier.delivered";
   if (next === "Returned") return "courier.returned";
   if (next === "Cancelled") return "courier.cancelled";
   if (next === "Exception") return "courier.exception";
   return null;
}
