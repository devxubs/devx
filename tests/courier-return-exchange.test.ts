import { describe, it, expect, vi } from "vitest";
import {
   applyProviderStatus,
   bookExchangeShipment,
   confirmManualReturn,
} from "@src/lib/courier/booking";
import {
   shipmentExceptionReasons,
   shipmentReturnStage,
} from "@src/lib/courier/shipmentView";

// Phase 5 Batch D: hermetic fake DB + clients.
let seq = 0;
const uniq = () => { const e: any = new Error("unique"); e.code = "P2002"; return e; };
function fakeDb() {
   const shipments: any[] = [], events: any[] = [], audits: any[] = [];
   const orders: Record<string, any> = {
      o1: { id: "o1", orderId: "ORD_1", isDeleted: false, dueAmount: 500, customer: { name: "Cust", phone: "01711111111", address: "House 1 Dhaka" } },
   };
   const db: any = { _shipments: shipments, _events: events, _orders: orders, _audits: audits,
      storeSetting: { findUnique: async () => ({ customConfig: {} }) },
      courierProvider: { findFirst: async ({ where }: any) => ({ id: 'prov-1', adapterId: where?.adapterId, integrationType: 'API', isActive: true, deliveryConfig: null, lastTestOk: true }) },
      order: { findUnique: async ({ where }: any) => orders[where.id] ?? null,
               update: async ({ where, data }: any) => Object.assign(orders[where.id], data) },
      courierShipment: {
         findUnique: async ({ where, include }: any) => {
            const row = shipments.find((s) => (where.id && s.id === where.id) || (where.idempotencyKey && s.idempotencyKey === where.idempotencyKey)) ?? null;
            if (row && include?.events) return { ...row, events: events.filter((e) => e.shipmentId === row.id) };
            return row;
         },
         findMany: async ({ where }: any) => shipments.filter((s) => s.orderId === where.orderId).sort((a, b) => b.createdAt - a.createdAt),
         create: async ({ data }: any) => {
            if (shipments.some((s) => s.idempotencyKey === data.idempotencyKey)) throw uniq();
            if (data.activeOrderKey && shipments.some((s) => s.activeOrderKey === data.activeOrderKey)) throw uniq();
            const row = { id: `s${++seq}`, consignmentId: null, trackingCode: null, shipmentState: null, providerStatus: null, deliveryCharge: null, failureReason: null, bookedAt: null, lastSyncAt: null, createdAt: new Date(Date.now() + seq), updatedAt: new Date(Date.now() + seq), ...data };
            shipments.push(row); return row;
         },
         updateMany: async ({ where, data }: any) => {
            const row = shipments.find((s) => s.id === where.id && (!where.bookingState || s.bookingState === where.bookingState) && (!("shipmentState" in where) || (s.shipmentState ?? null) === where.shipmentState));
            if (!row) return { count: 0 };
            if (data.activeOrderKey && shipments.some((s) => s.id !== where.id && s.activeOrderKey === data.activeOrderKey)) throw uniq();
            Object.assign(row, data); return { count: 1 };
         },
      },
      courierShipmentEvent: {
         create: async ({ data }: any) => { const r = { id: `e${++seq}`, createdAt: new Date(), ...data }; events.push(r); return r; },
         findFirst: async ({ where }: any) => events.find((e) => e.shipmentId === where.shipmentId && e.type === where.type) ?? null,
      },
      auditLog: { create: async ({ data }: any) => { audits.push(data); return data; } },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}
const actor = { id: "u1", label: "Admin" };
const deps = (db: any, client: any) => ({ db, switches: { globalEnabled: true, providerEnabled: { steadfast: true, pathao: true, redx: true, ecourier: true, taratari: true } }, configuredProviders: ["steadfast", "pathao", "redx", "ecourier", "taratari"] as any, verifiedProviders: ["steadfast", "pathao", "redx", "ecourier", "taratari"] as any, providerFactory: async () => client });
const ok = () => ({ createConsignment: vi.fn(async (i: any) => ({ consignmentId: `C-${i.invoice}`, trackingCode: "T", providerStatus: "pending", raw: {} })) });
function seed(db: any, over: any = {}) {
   const row = { id: `seed${++seq}`, orderId: "o1", provider: "steadfast", merchantRef: `M${seq}`, bookingState: "BOOKED", shipmentState: "In Courier", consignmentId: "S1", trackingCode: "T1", providerStatus: "in_transit", codAmount: 500, weightKg: 1, recipientCityId: null, recipientZoneId: null, recipientAreaId: null, idempotencyKey: `k${seq}`, activeOrderKey: "o1", attemptCount: 1, createdAt: new Date(), updatedAt: new Date(), lastSyncAt: new Date(), bookedAt: new Date(), ...over };
   db._shipments.push(row); return row;
}
const ev = (db: any, shipmentId: string, type: string, over: any = {}) =>
   db._events.push({ id: `e${++seq}`, shipmentId, type, providerStatus: null, detail: {}, createdAt: new Date(), ...over });

describe("return progression (Steadfast sync)", () => {
   it("return-progress then received append once; Order.status untouched", async () => {
      const db = fakeDb(); const s = seed(db);
      ev(db, s.id, "RETURN_REQUESTED");
      const r1 = await applyProviderStatus(db, s, "in_transit_return_in_progress", actor, "WEBHOOK");
      expect(db._events.filter((e: any) => e.type === "RETURN_IN_PROGRESS")).toHaveLength(1);
      await applyProviderStatus(db, r1, "in_transit_return_in_progress", actor, "WEBHOOK");
      expect(db._events.filter((e: any) => e.type === "RETURN_IN_PROGRESS")).toHaveLength(1);
      const cur = db._shipments[0];
      const r2 = await applyProviderStatus(db, cur, "delivered_received", actor, "WEBHOOK");
      // _received maps to Returned per statusMap return-progress rules
      expect(r2.shipmentState).toBe("Returned");
      expect(r2.activeOrderKey).toBeNull();
      expect(db._events.filter((e: any) => e.type === "RETURN_RECEIVED")).toHaveLength(1);
      expect(db._orders.o1.status).toBeUndefined();
      expect(shipmentReturnStage({ ...r2, events: db._events })).toBe("received");
   });
   it("no return event fabricated without a prior return request", async () => {
      const db = fakeDb(); const s = seed(db);
      await applyProviderStatus(db, s, "returned", actor, "SYNC");
      expect(db._events.some((e: any) => e.type.startsWith("RETURN_"))).toBe(false);
   });
   it("stale return (>72h, no receipt) is an exception; fresh is not", () => {
      const old = new Date(Date.now() - 100 * 3_600_000);
      const base = { bookingState: "BOOKED", shipmentState: "In Courier", provider: "steadfast", lastSyncAt: new Date() };
      expect(shipmentExceptionReasons({ ...base, events: [{ type: "RETURN_REQUESTED", createdAt: old }] })).toContain("return_stale");
      expect(shipmentExceptionReasons({ ...base, events: [{ type: "RETURN_REQUESTED", createdAt: new Date() }] })).not.toContain("return_stale");
   });
});

describe("manual return (unsupported providers)", () => {
   it("requested then received: auditable events, terminal, duplicate refused", async () => {
      const db = fakeDb(); const s = seed(db, { provider: "pathao" });
      const r1 = await confirmManualReturn(s.id, "requested", "Requested in Pathao panel", actor, deps(db, ok()));
      expect(r1.shipmentState).toBe("In Courier"); // unchanged, no fake outcome
      await expect(confirmManualReturn(s.id, "requested", "again", actor, deps(db, ok())))
         .rejects.toMatchObject({ code: "COURIER_RETURN_ALREADY_REQUESTED" });
      const r2 = await confirmManualReturn(s.id, "received", "Parcel back at warehouse", actor, deps(db, ok()));
      expect(r2.shipmentState).toBe("Returned");
      expect(r2.activeOrderKey).toBeNull();
      expect(db._events.map((e: any) => e.type)).toContain("RETURN_MANUAL_REQUESTED");
      expect(db._events.map((e: any) => e.type)).toContain("RETURN_MANUAL_RECEIVED");
      expect(db._audits.length).toBeGreaterThanOrEqual(2);
      expect(db._orders.o1.status).toBeUndefined();
   });
   it("Steadfast refused (API required); reason required; ambiguous locked", async () => {
      const db = fakeDb(); const sf = seed(db);
      await expect(confirmManualReturn(sf.id, "requested", "x", actor, deps(db, ok())))
         .rejects.toMatchObject({ code: "COURIER_RETURN_API_REQUIRED" });
      const px = seed(db, { provider: "redx", orderId: "o1", activeOrderKey: null });
      await expect(confirmManualReturn(px.id, "requested", " ", actor, deps(db, ok())))
         .rejects.toMatchObject({ code: "COURIER_RETURN_REASON_REQUIRED" });
      ev(db, px.id, "RETURN_REQUEST_AMBIGUOUS");
      await expect(confirmManualReturn(px.id, "received", "panel", actor, deps(db, ok())))
         .rejects.toMatchObject({ code: "COURIER_RETURN_AMBIGUOUS" });
   });
});

describe("exchange workflow", () => {
   it("linked exchange booked once; resubmit same key returns original, no duplicate parcel", async () => {
      const db = fakeDb(); const client = ok();
      const parent = seed(db, { shipmentState: "Returned", activeOrderKey: null });
      const input = { exchangeKey: "ex1", actor, actorIsAdmin: true };
      const first = await bookExchangeShipment(parent.id, input, deps(db, client));
      expect(first.bookingState).toBe("BOOKED");
      expect(first.id).not.toBe(parent.id);
      const second = await bookExchangeShipment(parent.id, input, deps(db, client));
      expect(second.id).toBe(first.id);
      expect(client.createConsignment).toHaveBeenCalledTimes(1);
      expect(db._events.some((e: any) => e.type === "EXCHANGE_BOOKED" && e.detail.exchangeShipmentId === first.id)).toBe(true);
      expect(db._events.some((e: any) => e.type === "EXCHANGE_LINKED" && e.detail.parentShipmentId === parent.id)).toBe(true);
      expect(db._orders.o1.status).toBeUndefined();
   });
   it("active original refused (schema boundary stated); FAILED refused", async () => {
      const db = fakeDb(); const client = ok();
      const active = seed(db);
      await expect(bookExchangeShipment(active.id, { exchangeKey: "ex2", actor, actorIsAdmin: true }, deps(db, client)))
         .rejects.toMatchObject({ code: "COURIER_EXCHANGE_NOT_ELIGIBLE" });
      const failed = seed(db, { bookingState: "FAILED", shipmentState: null, activeOrderKey: null });
      await expect(bookExchangeShipment(failed.id, { exchangeKey: "ex3", actor, actorIsAdmin: true }, deps(db, client)))
         .rejects.toMatchObject({ code: "COURIER_EXCHANGE_NOT_ELIGIBLE" });
      expect(client.createConsignment).not.toHaveBeenCalled();
   });
});
