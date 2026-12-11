import { describe, it, expect } from "vitest";
import {
   buildShipmentTimeline, buildTrackingUrl, courierEventSource,
   enrichShipment, exceptionActions, filterShipments,
   shipmentExceptionReasons, shipmentSyncState,
} from "@src/lib/courier/shipmentView";
import { resolveShipmentException } from "@src/lib/courier/booking";

// Phase 5 Batch B: timeline, tracking URL, filters, exception
// queue, stale detection, auditable staff resolution.

const now = new Date("2026-12-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const ship = (over: any = {}) => ({
   id: "s1", orderId: "o1", provider: "steadfast", merchantRef: "ORD_1",
   consignmentId: "C1", trackingCode: "T1", bookingState: "BOOKED",
   shipmentState: "In Courier", providerStatus: "in_transit",
   failureReason: null, bookedAt: hoursAgo(30), lastSyncAt: hoursAgo(1),
   createdAt: hoursAgo(30), events: [], order: { id: "o1", orderId: "ORD_1" },
   ...over,
});

describe("timeline", () => {
   it("orders chronologically and distinguishes provider vs system", () => {
      const timeline = buildShipmentTimeline([
         { id: "e3", type: "WEBHOOK", providerStatus: "delivered", createdAt: hoursAgo(1), detail: { mappedState: "Delivered" } },
         { id: "e1", type: "BOOKING_REQUESTED", providerStatus: null, createdAt: hoursAgo(5), detail: null },
         { id: "e2", type: "BOOKED", providerStatus: "pending", createdAt: hoursAgo(4), detail: null },
         { id: "e4", type: "EXCEPTION_RESOLVED", providerStatus: null, createdAt: hoursAgo(0.5), detail: { note: "called customer", reviewedBy: "Admin" } },
      ]);
      expect(timeline.map((t) => t.id)).toEqual(["e1", "e2", "e3", "e4"]);
      expect(timeline.map((t) => t.source)).toEqual(["system", "provider", "provider", "system"]);
      expect(timeline[2].label).toContain("webhook");
      expect(timeline[2].description).toContain("delivered");
      expect(timeline[3].description).toContain("called customer");
      expect(courierEventSource("CANCEL_CONFIRMED_MANUAL")).toBe("system");
      expect(courierEventSource("CANCELLED")).toBe("provider");
   });
});

describe("tracking URL", () => {
   it("builds encoded URL only from valid template + code", () => {
      expect(buildTrackingUrl("https://track.example.com/{trackingId}", "AB 12/3"))
         .toBe("https://track.example.com/AB%2012%2F3");
      expect(buildTrackingUrl("https://x.example/?c={consignmentId}", null, "C9"))
         .toBe("https://x.example/?c=C9");
   });
   it("rejects missing placeholder/code and unsafe URLs", () => {
      expect(buildTrackingUrl("https://x.example/track", "T1")).toBeNull();
      expect(buildTrackingUrl("https://x.example/{trackingId}", "")).toBeNull();
      expect(buildTrackingUrl("javascript:alert({trackingId})", "T1")).toBeNull();
      expect(buildTrackingUrl("https://user:pass@x.example/{trackingId}", "T1")).toBeNull();
      expect(buildTrackingUrl(null, "T1")).toBeNull();
      expect(buildTrackingUrl("not a url {trackingId}", "T1")).toBeNull();
   });
});

describe("stale + exceptions", () => {
   it("provider-aware thresholds; taratari unsupported, terminal excluded", () => {
      expect(shipmentSyncState(ship({ lastSyncAt: hoursAgo(25) }), now).state).toBe("stale"); // steadfast 24h
      expect(shipmentSyncState(ship({ provider: "pathao", lastSyncAt: hoursAgo(7) }), now).state).toBe("stale"); // pathao 6h
      expect(shipmentSyncState(ship({ provider: "pathao", lastSyncAt: hoursAgo(5) }), now).state).toBe("fresh");
      expect(shipmentSyncState(ship({ provider: "taratari", lastSyncAt: hoursAgo(999) }), now).state).toBe("unsupported");
      expect(shipmentSyncState(ship({ shipmentState: "Delivered", lastSyncAt: hoursAgo(999) }), now).state).toBe("terminal");
      expect(shipmentSyncState(ship({ lastSyncAt: null }), now).state).toBe("never");
   });
   it("exception reasons cover failed/ambiguous/held/stale", () => {
      expect(shipmentExceptionReasons(ship({ bookingState: "FAILED" }), now)).toContain("failed");
      expect(shipmentExceptionReasons(ship({ bookingState: "BOOKING" }), now)).toContain("ambiguous");
      expect(shipmentExceptionReasons(ship({ shipmentState: "Hold" }), now)).toContain("held");
      expect(shipmentExceptionReasons(ship({ shipmentState: "Exception" }), now)).toContain("exception");
      expect(shipmentExceptionReasons(ship({ lastSyncAt: hoursAgo(30) }), now)).toContain("stale");
      expect(shipmentExceptionReasons(ship(), now)).toEqual([]);
   });
   it("ambiguous locked; actions capability-safe", () => {
      expect(exceptionActions(ship({ bookingState: "BOOKING" }))).toMatchObject({ locked: true, canRetry: false, canRefresh: false, canReconcile: true });
      expect(exceptionActions(ship({ bookingState: "FAILED" })).canRetry).toBe(true);
      expect(exceptionActions(ship({ provider: "taratari" })).canRefresh).toBe(false);
      expect(exceptionActions(ship({ provider: "redx" })).canCancel).toBe(true);
      expect(exceptionActions(ship({ provider: "steadfast" })).canManualCancelConfirm).toBe(true);
   });
});

describe("filtering", () => {
   const rows = [
      ship({ id: "a" }),
      ship({ id: "b", provider: "redx", shipmentState: "Hold", merchantRef: "ORD_2" }),
      ship({ id: "c", provider: "pathao", bookingState: "FAILED", shipmentState: null, merchantRef: "ORD_3", bookedAt: hoursAgo(200), createdAt: hoursAgo(200) }),
      ship({ id: "d", provider: "paperfly", merchantRef: "ORD_4" }), // historical visibility
   ];
   it("filters provider/status/exception/sync/date/search", () => {
      expect(filterShipments(rows, { provider: "redx" }, now).map((r) => r.id)).toEqual(["b"]);
      expect(filterShipments(rows, { shipmentState: "Hold" }, now).map((r) => r.id)).toEqual(["b"]);
      expect(filterShipments(rows, { exceptionOnly: true }, now).map((r) => r.id)).toEqual(["b", "c"]);
      expect(filterShipments(rows, { syncState: "terminal" }, now).map((r) => r.id)).toEqual(["c"]);
      expect(filterShipments(rows, { dateFrom: hoursAgo(100).toISOString() }, now).map((r) => r.id)).toEqual(["a", "b", "d"]);
      expect(filterShipments(rows, { search: "ord_4" }, now).map((r) => r.id)).toEqual(["d"]);
   });
   it("enrich adds timeline/url/exception without mutating state", () => {
      const enriched = enrichShipment(ship({ shipmentState: "Hold" }),
         { trackingEnabled: true, trackingUrlTemplate: "https://t.example/{trackingId}" }, now);
      expect(enriched.trackingUrl).toBe("https://t.example/T1");
      expect(enriched.isException).toBe(true);
      expect(enriched.shipmentState).toBe("Hold");
      expect(enrichShipment(ship(), { trackingEnabled: false, trackingUrlTemplate: "https://t.example/{trackingId}" }, now).trackingUrl).toBeNull();
   });
});

describe("staff exception resolution (auditable, no state change)", () => {
   function fakeDb(shipment: any) {
      const events: any[] = [], audits: any[] = [];
      const db: any = {
         courierShipment: {
            findUnique: async () => ({ ...shipment, events }),
         },
         courierShipmentEvent: { create: async ({ data }: any) => { const r = { id: `e${events.length + 1}`, createdAt: new Date(), ...data }; events.push(r); return r; } },
         auditLog: { create: async ({ data }: any) => { audits.push(data); return data; } },
         $transaction: async (fn: any) => fn(db),
      };
      return { db, events, audits };
   }
   it("records event + audit, shipment state untouched, ambiguous stays locked", async () => {
      const shipment = ship({ bookingState: "BOOKING", shipmentState: null });
      const { db, events, audits } = fakeDb(shipment);
      const row = await resolveShipmentException("s1", "Checked panel, awaiting reply", { id: "u1", label: "Admin" }, { db });
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe("EXCEPTION_RESOLVED");
      expect(events[0].detail.reasons).toContain("ambiguous");
      expect(audits).toHaveLength(1);
      expect(row.bookingState).toBe("BOOKING"); // still locked
   });
   it("rejects non-exception and missing note", async () => {
      const { db } = fakeDb(ship({ bookedAt: new Date(), lastSyncAt: new Date(), createdAt: new Date() }));
      await expect(resolveShipmentException("s1", "note", { id: "u1", label: "A" }, { db }))
         .rejects.toMatchObject({ code: "COURIER_EXCEPTION_NOT_ELIGIBLE" });
      const held = fakeDb(ship({ shipmentState: "Hold" }));
      await expect(resolveShipmentException("s1", "  ", { id: "u1", label: "A" }, { db: held.db }))
         .rejects.toMatchObject({ code: "COURIER_EXCEPTION_NOTE_REQUIRED" });
   });
});
