/**
 * Provider status → internal status mapping (Phase 4 D5, Phase C1).
 *
 * Two consumers:
 *  - Order.courierStatus mirror (existing free-text vocabulary):
 *    mapSteadfastStatus / mapPathaoStatus pass unknown values
 *    through unchanged rather than guessing.
 *  - CourierShipment.shipmentState (closed vocabulary, see
 *    shipmentState.ts): mapToShipmentState returns null for
 *    unknown provider statuses — the raw string is always stored
 *    in providerStatus, so nothing is lost, and an unrecognized
 *    status never moves money-carrying state.
 */
import type { CourierProviderId } from "./config";
import type { ShipmentState } from "./shipmentState";

/**
 * Steadfast delivery statuses as documented in "API Documentation
 * V1" (researched 2026-11-20; NOT yet verified against a live
 * merchant account — D5). Statuses outside the documented set pass
 * through unchanged rather than being guessed at.
 */
const STEADFAST_STATUS_MAP: Record<string, string> = {
   pending: "Pending",
   in_review: "In Courier",
   in_transit: "In Courier",
   picked: "In Courier",
   hold: "Hold",
   delivered: "Delivered",
   // Partial delivery still means goods reached the customer; the
   // raw value stays in courierProviderStatus for the distinction.
   partial_delivered: "Delivered",
   cancelled: "Cancelled",
   unknown: "Unknown",
};

export function mapSteadfastStatus(raw: string): string {
   const key = String(raw || "").trim().toLowerCase();
   if (!key) return "Unknown";
   // Documented intermediates: *_approval_pending (e.g.
   // delivered_approval_pending) — the parcel is not final yet.
   if (key.endsWith("_approval_pending")) return "Pending";
   // Return-progress statuses (status_with_return_status_by_cid):
   // only *_received means goods are physically back.
   if (key.endsWith("_received")) return "Returned";
   if (key.includes("_return_")) return "In Courier";
   return STEADFAST_STATUS_MAP[key] ?? String(raw).trim();
}

/**
 * Pathao order statuses. Only "Pending" is enumerated in the
 * merchant API documentation; the rest come from corroborated
 * merchant-panel webhook event names (Order Created, Pickup
 * Requested, In Transit, Delivered, Delivery Failed, Returned)
 * and community integrations (Partial Delivered, Paid Return,
 * Cancelled, Out for Delivery). PROVISIONAL until sandbox/panel
 * verification (Phase C4) — unknown values pass through raw and
 * mapToShipmentState refuses to move state on them.
 */
const PATHAO_STATUS_MAP: Record<string, string> = {
   pending: "Pending",
   "order created": "Pending",
   "pickup requested": "Pending",
   picked: "In Courier",
   "out for delivery": "In Courier",
   "in transit": "In Courier",
   delivered: "Delivered",
   "partial delivered": "Delivered",
   returned: "Returned",
   "paid return": "Returned",
   cancelled: "Cancelled",
   "delivery failed": "Exception",
   hold: "Hold",
   "on hold": "Hold",
};

export function mapPathaoStatus(raw: string): string {
   const key = String(raw || "").trim().toLowerCase();
   if (!key) return "Unknown";
   return PATHAO_STATUS_MAP[key] ?? String(raw).trim();
}

/**
 * REDX statuses from the official OpenAPI docs: parcel info
 * example ("pickup-pending") and the webhook status table
 * (ready-for-delivery, delivery-in-progress, delivered,
 * agent-hold, agent-returning, returned, agent-area-change,
 * paid), plus "cancelled" (the documented cancel value).
 * "paid" is deliberately NOT mapped to a shipment state: it is
 * a payment event, and treating it as Delivered could terminal-
 * release a shipment on payment alone. It passes through raw
 * and mapToShipmentState leaves stored state untouched.
 */
const REDX_STATUS_MAP: Record<string, string> = {
   "pickup-pending": "Pending",
   "ready-for-delivery": "In Courier",
   "delivery-in-progress": "In Courier",
   delivered: "Delivered",
   "agent-hold": "Hold",
   "agent-returning": "In Courier",
   returned: "Returned",
   "agent-area-change": "Hold",
   cancelled: "Cancelled",
};

export function mapRedxStatus(raw: string): string {
   const key = String(raw || "").trim().toLowerCase();
   if (!key) return "Unknown";
   return REDX_STATUS_MAP[key] ?? String(raw).trim();
}

/**
 * eCourier statuses from the official v5.5 /track example
 * history (Initiated, Picked Up, In Source Branch, In Transit,
 * In Destination Branch, On the way to Delivery, Delivered)
 * plus "Initiated API" (cancel-eligibility text) and
 * "Cancelled" (our label for a provider-confirmed cancel-order
 * success). No other vocabulary is documented — unknown values
 * pass through raw and never move shipment state.
 */
const ECOURIER_STATUS_MAP: Record<string, string> = {
   initiated: "Pending",
   "initiated api": "Pending",
   "picked up": "In Courier",
   "in source branch": "In Courier",
   "in transit": "In Courier",
   "in destination branch": "In Courier",
   "on the way to delivery": "In Courier",
   delivered: "Delivered",
   cancelled: "Cancelled",
   canceled: "Cancelled",
};

export function mapEcourierStatus(raw: string): string {
   const key = String(raw || "").trim().toLowerCase();
   if (!key) return "Unknown";
   return ECOURIER_STATUS_MAP[key] ?? String(raw).trim();
}

const SHIPMENT_STATE_VALUES = new Set<string>([
   "Pending",
   "In Courier",
   "Delivered",
   "Returned",
   "Cancelled",
   "Hold",
   "Exception",
]);

/**
 * Map a raw provider status into the closed shipmentState
 * vocabulary. Returns null for unknown/unmapped statuses: the
 * caller records the raw value + an event and leaves stored
 * state untouched.
 */
export function mapToShipmentState(
   provider: CourierProviderId,
   raw: string,
): ShipmentState | null {
   // Taratari Express is create-only: no provider status
   // vocabulary exists, so nothing ever maps to a shipment
   // state (never borrow another provider's vocabulary).
   if (provider === "taratari") return null;
   const mapped =
      provider === "steadfast"
         ? mapSteadfastStatus(raw)
         : provider === "redx"
           ? mapRedxStatus(raw)
           : provider === "ecourier"
             ? mapEcourierStatus(raw)
             : mapPathaoStatus(raw);
   return SHIPMENT_STATE_VALUES.has(mapped)
      ? (mapped as ShipmentState)
      : null;
}
