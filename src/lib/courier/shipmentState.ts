/**
 * Shipment lifecycle state machine (Phase C1) — server-side only.
 *
 * Two separate lifecycles, never merged:
 *  - bookingState: the booking attempt only
 *    (REQUESTED | BOOKING | BOOKED | FAILED).
 *  - shipmentState: the parcel's delivery outcome once booked
 *    (Pending | In Courier | Delivered | Returned | Cancelled |
 *    Hold | Exception). Cancellation and return are shipmentState
 *    outcomes, never bookingState values.
 *
 * Order.status (the customizable internal lifecycle) is never
 * read or written by courier code.
 *
 * activeOrderKey invariant: populated (= orderId) while the
 * shipment is non-terminal, released (NULL) atomically with the
 * terminal transition. Terminal = bookingState FAILED, or
 * shipmentState Delivered / Returned / Cancelled.
 */

export const BOOKING_STATES = [
   "REQUESTED",
   "BOOKING",
   "BOOKED",
   "FAILED",
] as const;
export type BookingState = (typeof BOOKING_STATES)[number];

export const SHIPMENT_STATES = [
   "Pending",
   "In Courier",
   "Delivered",
   "Returned",
   "Cancelled",
   "Hold",
   "Exception",
] as const;
export type ShipmentState = (typeof SHIPMENT_STATES)[number];

export const TERMINAL_SHIPMENT_STATES: ReadonlySet<string> = new Set([
   "Delivered",
   "Returned",
   "Cancelled",
]);

export function isTerminalShipment(
   bookingState: string,
   shipmentState: string | null | undefined,
): boolean {
   if (bookingState === "FAILED") return true;
   return !!shipmentState && TERMINAL_SHIPMENT_STATES.has(shipmentState);
}

/** Legal bookingState transitions. Anything else is a bug or a race. */
const BOOKING_TRANSITIONS: Record<BookingState, BookingState[]> = {
   REQUESTED: ["BOOKING", "FAILED"],
   // BOOKING -> BOOKING is the retry re-entry after FAILED only;
   // an ambiguous BOOKING row never transitions without
   // reconciliation (enforced in booking.ts, not here).
   BOOKING: ["BOOKED", "FAILED"],
   BOOKED: [],
   FAILED: ["BOOKING"], // retry: same row, same merchantRef
};

export function canTransitionBooking(
   from: string,
   to: BookingState,
): boolean {
   const allowed = BOOKING_TRANSITIONS[from as BookingState];
   return !!allowed && allowed.includes(to);
}

/**
 * Monotonic shipmentState guard. Returns the state to store, or
 * null when the incoming state must be recorded as an event only
 * (late/stale notification) without changing stored state.
 *
 * Rules:
 *  - Terminal states never regress or change.
 *  - Non-terminal states may move forward or sideways
 *    (Pending -> In Courier -> Hold -> In Courier ...), because
 *    providers legitimately report holds and exceptions.
 *  - "Pending" never overwrites a more advanced non-terminal
 *    state (stale webhook protection).
 */
const SHIPMENT_RANK: Record<string, number> = {
   Pending: 0,
   "In Courier": 1,
   Hold: 1,
   Exception: 1,
   Delivered: 2,
   Returned: 2,
   Cancelled: 2,
};

export function nextShipmentState(
   current: string | null | undefined,
   incoming: string,
): string | null {
   if (!SHIPMENT_STATES.includes(incoming as ShipmentState)) return null;
   if (!current) return incoming;
   if (TERMINAL_SHIPMENT_STATES.has(current)) return null;
   if (current === incoming) return null; // no-op, event only
   const currentRank = SHIPMENT_RANK[current] ?? 1;
   const incomingRank = SHIPMENT_RANK[incoming] ?? 1;
   if (incomingRank < currentRank) return null;
   return incoming;
}

/**
 * Per-attempt merchant reference. First booking for an order uses
 * the order reference itself; each rebooking after a terminal
 * shipment suffixes -R2, -R3, ... (Steadfast invoice must be
 * unique per merchant account; Pathao merchant_order_id gets the
 * same treatment so our own uniqueness never depends on
 * undocumented provider duplicate behavior).
 */
export function merchantRefForAttempt(
   orderRef: string,
   priorShipmentCount: number,
): string {
   const base = String(orderRef || "").trim();
   if (priorShipmentCount <= 0) return base;
   return `${base}-R${priorShipmentCount + 1}`;
}

/** Bangladesh mobile: 11 digits starting 01, optional +880/880 prefix. */
export function normalizeBdPhone(raw: string): string | null {
   const digits = String(raw || "").replace(/[\s-]/g, "");
   const match = digits.match(/^(?:\+?880)?0?(1[3-9]\d{8})$/);
   return match ? `0${match[1]}` : null;
}

export const PATHAO_WEIGHT_DEFAULT_KG = 1;
export const PATHAO_WEIGHT_MIN_KG = 0.5;
export const PATHAO_WEIGHT_MAX_KG = 10;

export function resolvePathaoWeightKg(
   override: number | null | undefined,
): number | null {
   const weight =
      override === null || override === undefined
         ? PATHAO_WEIGHT_DEFAULT_KG
         : Number(override);
   if (
      !Number.isFinite(weight) ||
      weight < PATHAO_WEIGHT_MIN_KG ||
      weight > PATHAO_WEIGHT_MAX_KG
   ) {
      return null;
   }
   return Math.round(weight * 100) / 100;
}
