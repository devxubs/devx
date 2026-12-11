import { describe, it, expect, vi } from "vitest";
import { bulkBookShipments, bulkCancelShipments, bulkRetryShipments, confirmManualCancellation } from "@src/lib/courier/booking";
import { CourierApiError } from "@src/lib/courier/errors";

// Phase 5 Batch A bulk service: hermetic fake DB + clients.
let seq = 0;
const uniq = () => { const e: any = new Error("unique"); e.code = "P2002"; return e; };
function fakeDb(orderIds = ["o1", "o2", "o3"]) {
   const shipments: any[] = [], events: any[] = [], audits: any[] = [];
   const orders: Record<string, any> = {};
   for (const id of orderIds) orders[id] = { id, orderId: `ORD_${id}`, isDeleted: false, dueAmount: 500, customer: { name: "Cust", phone: "01711111111", address: "House 1 Dhaka" } };
   const db: any = { _shipments: shipments, _events: events, _orders: orders,
      storeSetting: { findUnique: async () => ({ customConfig: {} }) },
      courierProvider: { findFirst: async ({ where }: any) => ({ id: 'prov-1', adapterId: where?.adapterId, integrationType: 'API', isActive: true, deliveryConfig: null, lastTestOk: true }) },
      order: { findUnique: async ({ where }: any) => orders[where.id] ?? null,
               update: async ({ where, data }: any) => Object.assign(orders[where.id], data) },
      courierShipment: {
         findUnique: async ({ where }: any) => shipments.find((s) => (where.id && s.id === where.id) || (where.idempotencyKey && s.idempotencyKey === where.idempotencyKey)) ?? null,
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
            const { attemptCount, ...rest } = data; Object.assign(row, rest);
            if (attemptCount?.increment) row.attemptCount += attemptCount.increment;
            return { count: 1 };
         },
      },
      courierShipmentEvent: { create: async ({ data }: any) => { const r = { id: `e${++seq}`, createdAt: new Date(), ...data }; events.push(r); return r; },
         findFirst: async ({ where }: any) => events.find((e) => e.shipmentId === where.shipmentId && e.type === where.type) ?? null },
      auditLog: { create: async ({ data }: any) => { audits.push(data); return data; } },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}
const actor = { id: "u1", label: "Admin" };
const deps = (db: any, client: any) => ({ db, switches: { globalEnabled: true, providerEnabled: { steadfast: true, pathao: true, redx: true, ecourier: true, taratari: true } }, configuredProviders: ["steadfast", "pathao", "redx", "ecourier", "taratari"] as any, verifiedProviders: ["steadfast", "pathao", "redx", "ecourier", "taratari"] as any, providerFactory: async () => client });
const ok = (over: any = {}) => ({ capabilities: { cancelShipment: true }, createConsignment: vi.fn(async (i: any) => ({ consignmentId: `C-${i.invoice}`, trackingCode: "T", providerStatus: "pending", raw: {} })), cancelShipment: vi.fn(async () => ({ providerStatus: "cancelled", raw: {} })), ...over });

describe("bulk booking", () => {
   it("partial failure: ineligible never reaches provider, others book", async () => {
      const db = fakeDb(); db._orders.o2.customer.phone = "bad";
      const client = ok();
      const { results, summary } = await bulkBookShipments({ provider: "steadfast", batchKey: "b1", items: [{ orderId: "o1" }, { orderId: "o2" }, { orderId: "o3" }], actor, actorIsAdmin: true }, deps(db, client));
      expect(results.map((r) => r.outcome)).toEqual(["booked", "ineligible", "booked"]);
      expect(summary).toMatchObject({ total: 3, ok: 2, booked: 2, ineligible: 1 });
      expect(client.createConsignment).toHaveBeenCalledTimes(2);
   });
   it("resubmitting same batch is idempotent", async () => {
      const db = fakeDb(); const client = ok();
      const input = { provider: "pathao" as const, batchKey: "b2", items: [{ orderId: "o1", recipientCityId: 1, recipientZoneId: 2 }], actor, actorIsAdmin: true };
      const first = await bulkBookShipments(input, deps(db, client));
      // Pre-flight now sees active shipment; deterministic key path
      // is exercised via bookShipment directly on resubmit of a
      // failed-then-booked row — here assert no duplicate parcel:
      const second = await bulkBookShipments(input, deps(db, client));
      expect(first.results[0].outcome).toBe("booked");
      expect(second.results[0].outcome).toBe("booked");
      expect(second.results[0].shipmentId).toBe(first.results[0].shipmentId);
      expect(client.createConsignment).toHaveBeenCalledTimes(1);
      expect(db._shipments).toHaveLength(1);
   });
   it("ambiguous outcome reported, lock held, not retried in batch", async () => {
      const db = fakeDb();
      const client = ok({ createConsignment: vi.fn(async () => { throw new CourierApiError("redx", null, "timeout", "timeout"); }) });
      const { results } = await bulkBookShipments({ provider: "redx", batchKey: "b3", items: [{ orderId: "o1", recipientAreaId: 5 }], actor, actorIsAdmin: true }, deps(db, client));
      expect(results[0].outcome).toBe("ambiguous");
      expect(db._shipments[0].bookingState).toBe("BOOKING");
      expect(db._shipments[0].activeOrderKey).toBe("o1");
   });
   it("cap 50 and duplicate orders enforced; ecourier/taratari inputs preflight", async () => {
      const db = fakeDb(); const client = ok();
      await expect(bulkBookShipments({ provider: "steadfast", batchKey: "b", items: Array.from({ length: 51 }, (_, i) => ({ orderId: `x${i}` })), actor, actorIsAdmin: true }, deps(db, client))).rejects.toMatchObject({ code: "COURIER_BULK_TOO_LARGE" });
      const dup = await bulkBookShipments({ provider: "steadfast", batchKey: "b4", items: [{ orderId: "o1" }, { orderId: "o1" }], actor, actorIsAdmin: true }, deps(db, client));
      expect(dup.results[1].code).toBe("COURIER_BULK_DUPLICATE_ORDER");
      const ec = await bulkBookShipments({ provider: "ecourier", batchKey: "b5", items: [{ orderId: "o2" }], actor, actorIsAdmin: true }, deps(db, client));
      expect(ec.results[0].outcome).toBe("ineligible");
      const tt = await bulkBookShipments({ provider: "taratari", batchKey: "b6", items: [{ orderId: "o3" }], actor, actorIsAdmin: true }, deps(db, client));
      expect(tt.results[0].outcome).toBe("ineligible");
   });
});

describe("bulk retry / cancel", () => {
   async function seed(db: any, over: any) {
      const row = { id: `seed${++seq}`, orderId: "o1", provider: "steadfast", merchantRef: `M${seq}`, bookingState: "FAILED", shipmentState: null, consignmentId: null, codAmount: 500, weightKg: null, recipientCityId: null, recipientZoneId: null, recipientAreaId: null, idempotencyKey: `k${seq}`, activeOrderKey: null, attemptCount: 1, createdAt: new Date(), updatedAt: new Date(), ...over };
      db._shipments.push(row); return row;
   }
   it("retry only FAILED; ambiguous excluded; COD preserved", async () => {
      const db = fakeDb(); const client = ok();
      const failed = await seed(db, {});
      const amb = await seed(db, { orderId: "o2", bookingState: "BOOKING", activeOrderKey: "o2" });
      const { results } = await bulkRetryShipments([failed.id, amb.id], actor, deps(db, client));
      expect(results[0].outcome).toBe("retried");
      expect(Number(results[0].shipment.codAmount)).toBe(500);
      expect(results[1]).toMatchObject({ ok: false, code: "COURIER_RETRY_NOT_ELIGIBLE" });
      expect(client.createConsignment).toHaveBeenCalledTimes(1);
   });
   it("cancel capable provider confirmed; unsupported manual_required then manual confirm event", async () => {
      const db = fakeDb(); const client = ok();
      const redx = await seed(db, { provider: "redx", bookingState: "BOOKED", shipmentState: "Pending", consignmentId: "R1", activeOrderKey: "o1" });
      const sf = await seed(db, { orderId: "o2", bookingState: "BOOKED", shipmentState: "Pending", consignmentId: "S1", activeOrderKey: "o2" });
      const noCap = ok({ capabilities: { cancelShipment: false }, cancelShipment: undefined });
      // factory returns same client; use capable for redx then swap
      const first = await bulkCancelShipments([redx.id], { reason: "customer" }, actor, deps(db, client));
      expect(first.results[0].outcome).toBe("cancelled");
      const second = await bulkCancelShipments([sf.id], {}, actor, deps(db, noCap));
      expect(second.results[0]).toMatchObject({ ok: false, outcome: "manual_required" });
      expect(db._shipments.find((s: any) => s.id === sf.id).shipmentState).toBe("Pending");
      const third = await bulkCancelShipments([sf.id], { manualConfirmed: true, reason: "Cancelled in Steadfast panel" }, actor, deps(db, noCap));
      expect(third.results[0].outcome).toBe("manual_confirmed");
      expect(db._events.some((e: any) => e.type === "CANCEL_CONFIRMED_MANUAL")).toBe(true);
      expect(db._orders.o2.status).toBeUndefined();
   });
   it("manual confirm refused for cancel-capable provider and without reason", async () => {
      const db = fakeDb();
      const redx = await seed(db, { provider: "redx", bookingState: "BOOKED", shipmentState: "Pending", consignmentId: "R1", activeOrderKey: "o1" });
      await expect(confirmManualCancellation(redx.id, "x", actor, deps(db, ok()))).rejects.toMatchObject({ code: "COURIER_CANCEL_API_REQUIRED" });
      const sf = await seed(db, { orderId: "o2", bookingState: "BOOKED", shipmentState: "Pending", consignmentId: "S1", activeOrderKey: "o2" });
      await expect(confirmManualCancellation(sf.id, " ", actor, deps(db, ok()))).rejects.toMatchObject({ code: "COURIER_CANCEL_REASON_REQUIRED" });
   });
});
