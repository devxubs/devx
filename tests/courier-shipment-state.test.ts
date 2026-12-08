import { describe, it, expect } from "vitest";
import {
   canTransitionBooking,
   isTerminalShipment,
   merchantRefForAttempt,
   nextShipmentState,
   normalizeBdPhone,
   resolvePathaoWeightKg,
} from "@src/lib/courier/shipmentState";
import { mapToShipmentState } from "@src/lib/courier/statusMap";
import { isAmbiguousBookingError } from "@src/lib/courier/booking";
import { CourierApiError } from "@src/lib/courier/errors";

describe("shipment state machine (C1)", () => {
   it("booking transitions are closed and directional", () => {
      expect(canTransitionBooking("REQUESTED", "BOOKING")).toBe(true);
      expect(canTransitionBooking("BOOKING", "BOOKED")).toBe(true);
      expect(canTransitionBooking("BOOKING", "FAILED")).toBe(true);
      expect(canTransitionBooking("FAILED", "BOOKING")).toBe(true);
      expect(canTransitionBooking("BOOKED", "FAILED")).toBe(false);
      expect(canTransitionBooking("BOOKED", "BOOKING")).toBe(false);
      expect(canTransitionBooking("FAILED", "BOOKED")).toBe(false);
   });

   it("terminal detection covers FAILED and final shipment states", () => {
      expect(isTerminalShipment("FAILED", null)).toBe(true);
      expect(isTerminalShipment("BOOKED", "Delivered")).toBe(true);
      expect(isTerminalShipment("BOOKED", "Returned")).toBe(true);
      expect(isTerminalShipment("BOOKED", "Cancelled")).toBe(true);
      expect(isTerminalShipment("BOOKED", "In Courier")).toBe(false);
      expect(isTerminalShipment("BOOKING", null)).toBe(false);
   });

   it("monotonic guard: terminal never regresses, stale Pending ignored", () => {
      expect(nextShipmentState("Delivered", "In Courier")).toBeNull();
      expect(nextShipmentState("Returned", "Delivered")).toBeNull();
      expect(nextShipmentState("In Courier", "Pending")).toBeNull();
      expect(nextShipmentState("Pending", "In Courier")).toBe("In Courier");
      expect(nextShipmentState("In Courier", "Hold")).toBe("Hold");
      expect(nextShipmentState("Hold", "Delivered")).toBe("Delivered");
      expect(nextShipmentState(null, "Pending")).toBe("Pending");
      expect(nextShipmentState("Pending", "Pending")).toBeNull();
      expect(nextShipmentState("Pending", "Bogus")).toBeNull();
   });

   it("merchantRef suffixes per rebooking attempt", () => {
      expect(merchantRefForAttempt("ORD_12", 0)).toBe("ORD_12");
      expect(merchantRefForAttempt("ORD_12", 1)).toBe("ORD_12-R2");
      expect(merchantRefForAttempt("ORD_12", 2)).toBe("ORD_12-R3");
   });

   it("BD phone normalization", () => {
      expect(normalizeBdPhone("01711111111")).toBe("01711111111");
      expect(normalizeBdPhone("+8801711111111")).toBe("01711111111");
      expect(normalizeBdPhone("880 1711-111111")).toBe("01711111111");
      expect(normalizeBdPhone("12345")).toBeNull();
      expect(normalizeBdPhone("")).toBeNull();
   });

   it("Pathao weight default and bounds", () => {
      expect(resolvePathaoWeightKg(null)).toBe(1);
      expect(resolvePathaoWeightKg(undefined)).toBe(1);
      expect(resolvePathaoWeightKg(0.5)).toBe(0.5);
      expect(resolvePathaoWeightKg(10)).toBe(10);
      expect(resolvePathaoWeightKg(0.4)).toBeNull();
      expect(resolvePathaoWeightKg(10.5)).toBeNull();
      expect(resolvePathaoWeightKg(Number.NaN)).toBeNull();
   });

   it("unknown provider statuses never move shipment state", () => {
      expect(mapToShipmentState("steadfast", "delivered")).toBe("Delivered");
      expect(mapToShipmentState("steadfast", "cancelled_return_received")).toBe(
         "Returned",
      );
      expect(mapToShipmentState("steadfast", "some_future_status")).toBeNull();
      expect(mapToShipmentState("pathao", "Pending")).toBe("Pending");
      expect(mapToShipmentState("pathao", "Delivery Failed")).toBe("Exception");
      expect(mapToShipmentState("pathao", "Mystery")).toBeNull();
   });

   it("ambiguity classification: uncertain outcomes stay ambiguous (H1)", () => {
      expect(
         isAmbiguousBookingError(
            new CourierApiError("pathao", null, "x", "timeout"),
         ),
      ).toBe(true);
      expect(
         isAmbiguousBookingError(
            new CourierApiError("pathao", null, "x", "network"),
         ),
      ).toBe(true);
      expect(
         isAmbiguousBookingError(new CourierApiError("pathao", 503, "x")),
      ).toBe(true);
      expect(
         isAmbiguousBookingError(
            new CourierApiError("pathao", 422, "x", "provider_rejected"),
         ),
      ).toBe(false);
      expect(
         isAmbiguousBookingError(new CourierApiError("pathao", 429, "x")),
      ).toBe(false);
      // H1: invalid/incomplete 200 + unknown post-send errors are
      // ambiguous; only definitive rejection is safe to fail.
      expect(
         isAmbiguousBookingError(
            new CourierApiError("pathao", 200, "x", "invalid_response"),
         ),
      ).toBe(true);
      expect(isAmbiguousBookingError(new Error("boom"))).toBe(true);
   });
});
