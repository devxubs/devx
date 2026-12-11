import { describe, it, expect, vi } from "vitest";
import {
   createPickupLocation,
   updatePickupLocation,
   deletePickupLocation,
   listPickupLocations,
   resolvePickupForBooking,
   resolvePickupAreaForQuote,
   validatePickupLocationInput,
} from "@src/lib/courier/pickupLocations";
import { bookShipment, retryShipment } from "@src/lib/courier/booking";
import { CourierApiError } from "@src/lib/courier/errors";

// Batch 3 pickup locations: in-memory fakes only — no DB, no
// provider calls, no real bookings.

const actor = { id: "admin-1", label: "Admin" };
let seq = 0;

function pickupDb() {
   const locations: any[] = [];
   const audits: any[] = [];
   const db: any = {
      _locations: locations,
      _audits: audits,
      warehouse: {
         findFirst: async ({ where }: any) =>
            where.id === "wh-1" ? { id: "wh-1" } : null,
      },
      courierPickupLocation: {
         findMany: async () =>
            locations.filter((l) => !l.isDeleted),
         findFirst: async ({ where }: any) =>
            locations.find(
               (l) =>
                  (where.id === undefined || l.id === where.id) &&
                  (where.name === undefined || l.name === where.name) &&
                  (where.isDeleted === undefined || l.isDeleted === where.isDeleted) &&
                  (where.isDefault === undefined || l.isDefault === where.isDefault) &&
                  (!where.id?.not || l.id !== where.id.not),
            ) ?? null,
         create: async ({ data }: any) => {
            const row = { id: `pick-${++seq}`, isDeleted: false, deletedAt: null, createdAt: new Date(), updatedAt: new Date(), ...data };
            locations.push(row);
            return row;
         },
         update: async ({ where, data }: any) => {
            const row = locations.find((l) => l.id === where.id);
            Object.assign(row, data);
            return row;
         },
         updateMany: async ({ where, data }: any) => {
            let count = 0;
            for (const l of locations) {
               if (
                  (where.isDefault === undefined || l.isDefault === where.isDefault) &&
                  (where.isDeleted === undefined || l.isDeleted === where.isDeleted) &&
                  (!where.id?.not || l.id !== where.id.not)
               ) { Object.assign(l, data); count++; }
            }
            return { count };
         },
      },
      auditLog: { create: async ({ data }: any) => { audits.push(data); return data; } },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}

describe("pickup location CRUD", () => {
   it("validates name, phone and provider IDs", () => {
      expect(() => validatePickupLocationInput({})).toThrow(/name is required/);
      expect(() => validatePickupLocationInput({ name: "A", phone: "123" })).toThrow(/Bangladesh/);
      expect(() => validatePickupLocationInput({ name: "A", pathaoStoreId: -1 })).toThrow(/positive integer/);
      expect(() => validatePickupLocationInput({ name: "A", redxPickupAreaId: 1.5 })).toThrow(/positive integer/);
      const ok = validatePickupLocationInput({ name: " Main ", phone: "01711111111", pathaoStoreId: "42" });
      expect(ok.name).toBe("Main");
      expect(ok.pathaoStoreId).toBe(42);
   });

   it("single default is transaction-safe; audit carries field names only", async () => {
      const db = pickupDb();
      const a = await createPickupLocation({ name: "A", isDefault: true, phone: "01711111111", address: "Secret Street 1" }, actor, db);
      const b = await createPickupLocation({ name: "B", isDefault: true }, actor, db);
      const list = await listPickupLocations(db);
      expect(list.filter((l: any) => l.isDefault)).toHaveLength(1);
      expect(list.find((l: any) => l.isDefault)?.id).toBe(b.id);
      await updatePickupLocation(a.id, { name: "A", isDefault: true }, actor, db);
      expect((await listPickupLocations(db)).filter((l: any) => l.isDefault)[0].id).toBe(a.id);
      const auditText = JSON.stringify(db._audits);
      expect(auditText).not.toContain("Secret Street");
      expect(auditText).not.toContain("01711111111");
      expect(db._audits.every((x: any) => x.entityType === "COURIER_PICKUP_LOCATION")).toBe(true);
   });

   it("duplicate active name and unknown warehouse rejected; soft-delete hides", async () => {
      const db = pickupDb();
      const a = await createPickupLocation({ name: "Main", warehouseId: "wh-1" }, actor, db);
      await expect(createPickupLocation({ name: "Main" }, actor, db)).rejects.toThrow(/already exists/);
      await expect(createPickupLocation({ name: "Other", warehouseId: "nope" }, actor, db)).rejects.toThrow(/warehouse does not exist/);
      await deletePickupLocation(a.id, actor, db);
      expect(await listPickupLocations(db)).toHaveLength(0);
      // Name reusable after soft-delete.
      await expect(createPickupLocation({ name: "Main" }, actor, db)).resolves.toBeTruthy();
   });
});

describe("pickup resolution semantics", () => {
   it("explicit Pathao location without Store ID hard-fails; legacy returns null", async () => {
      const db = pickupDb();
      const loc = await createPickupLocation({ name: "NoStore" }, actor, db);
      await expect(resolvePickupForBooking(db, "pathao", loc.id)).rejects.toThrow(/no Pathao Store ID/);
      await expect(resolvePickupForBooking(db, "pathao", null)).resolves.toBeNull();
      await expect(resolvePickupForBooking(db, "pathao", "missing")).rejects.toThrow(/does not exist/);
   });

   it("REDX store transmitted when present; quote area explicit/default/legacy", async () => {
      const db = pickupDb();
      const loc = await createPickupLocation(
         { name: "R", redxPickupStoreId: 7, redxPickupAreaId: 99, isDefault: true }, actor, db);
      const resolved = await resolvePickupForBooking(db, "redx", loc.id);
      expect(resolved?.storeId).toBe("7");
      expect(await resolvePickupAreaForQuote(db, loc.id)).toBe(99);
      expect(await resolvePickupAreaForQuote(db, null)).toBe(99); // default
      const bare = await createPickupLocation({ name: "Bare" }, actor, db);
      await expect(resolvePickupAreaForQuote(db, bare.id)).rejects.toThrow(/no REDX pickup area ID/);
      const empty = pickupDb();
      expect(await resolvePickupAreaForQuote(empty, null)).toBeUndefined();
   });
});

// --- Booking snapshot integration (minimal fake, mocked client) ---
function bookingDb(locations: any[]) {
   const shipments: any[] = [];
   const events: any[] = [];
   const order = {
      id: "order-1", orderId: "ORD_12", isDeleted: false, dueAmount: 880,
      customer: { name: "Test", phone: "01711111111", address: "House 1, Dhaka" },
      items: [],
   };
   const db: any = {
      _shipments: shipments,
      storeSetting: { findUnique: async () => ({ customConfig: {} }) },
      courierProvider: {
         findFirst: async ({ where }: any) => ({
            id: "prov-1", adapterId: where.adapterId, integrationType: "API",
            isActive: true, deliveryConfig: null, lastTestOk: true,
         }),
      },
      courierPickupLocation: {
         findFirst: async ({ where }: any) =>
            locations.find((l) => l.id === where.id && !l.isDeleted) ?? null,
      },
      order: {
         findUnique: async () => order,
         update: async ({ data }: any) => Object.assign(order, data),
      },
      courierShipment: {
         findUnique: async ({ where }: any) =>
            shipments.find((s) => s.id === where.id || s.idempotencyKey === where.idempotencyKey) ?? null,
         findMany: async () => [...shipments].sort((a, b) => b.createdAt - a.createdAt),
         create: async ({ data }: any) => {
            const row = { id: `ship-${++seq}`, consignmentId: null, trackingCode: null, shipmentState: null, providerStatus: null, deliveryCharge: null, failureReason: null, bookedAt: null, lastSyncAt: null, createdAt: new Date(Date.now() + seq), updatedAt: new Date(), ...data };
            shipments.push(row);
            return row;
         },
         updateMany: async ({ where, data }: any) => {
            const row = shipments.find((s) => s.id === where.id && (!where.bookingState || s.bookingState === where.bookingState));
            if (!row) return { count: 0 };
            const { attemptCount, ...rest } = data;
            Object.assign(row, rest);
            if (attemptCount?.increment) row.attemptCount += attemptCount.increment;
            return { count: 1 };
         },
      },
      courierShipmentEvent: {
         create: async ({ data }: any) => { const r = { id: `evt-${++seq}`, createdAt: new Date(), ...data }; events.push(r); return r; },
         findFirst: async () => null,
      },
      auditLog: { create: async ({ data }: any) => data },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}

const switchesOn = {
   globalEnabled: true,
   providerEnabled: { steadfast: true, pathao: true, redx: true, ecourier: true, taratari: true },
};

describe("booking pickup snapshot", () => {
   it("Pathao booking sends selected store, snapshots it, retry reuses snapshot after location edit", async () => {
      const locations = [{ id: "pick-1", name: "Main", pathaoStoreId: 42, isDeleted: false }];
      const db = bookingDb(locations);
      const calls: any[] = [];
      let failFirst = true;
      const client = {
         id: "pathao",
         createConsignment: vi.fn(async (input: any) => {
            calls.push(input);
            if (failFirst) {
               failFirst = false;
               throw new CourierApiError("pathao", 400, "rejected", "provider_rejected");
            }
            return { consignmentId: "P1", trackingCode: "T1", deliveryCharge: 60, providerStatus: "Pending", raw: {} };
         }),
         getStatus: vi.fn(async () => ({ providerStatus: "Pending", raw: {} })),
      };
      const deps = {
         db, switches: switchesOn,
         configuredProviders: ["pathao"] as any, verifiedProviders: ["pathao"] as any,
         providerFactory: async () => client,
      } as any;
      const failed = await bookShipment({
         orderId: "order-1", provider: "pathao", idempotencyKey: "k1",
         pickupLocationId: "pick-1", actor, actorIsAdmin: true,
      }, deps);
      expect(failed.bookingState).toBe("FAILED");
      expect(failed.pickupLocationId).toBe("pick-1");
      expect(failed.pickupNameSnapshot).toBe("Main");
      expect(failed.pickupProviderStoreId).toBe("42");
      expect(calls[0].storeId).toBe("42");
      // Location edited after failure: retry must keep snapshot 42.
      locations[0].pathaoStoreId = 999;
      const retried = await retryShipment(failed.id, actor, deps);
      expect(retried.bookingState).toBe("BOOKED");
      expect(calls[1].storeId).toBe("42");
   });

   it("explicit location missing Pathao Store ID blocks before any provider call", async () => {
      const db = bookingDb([{ id: "pick-2", name: "Bare", pathaoStoreId: null, isDeleted: false }]);
      const client = { id: "pathao", createConsignment: vi.fn(async () => { throw new Error("must not be called"); }), getStatus: vi.fn() };
      await expect(bookShipment({
         orderId: "order-1", provider: "pathao", idempotencyKey: "k2",
         pickupLocationId: "pick-2", actor, actorIsAdmin: true,
      }, {
         db, switches: switchesOn,
         configuredProviders: ["pathao"] as any, verifiedProviders: ["pathao"] as any,
         providerFactory: async () => client,
      } as any)).rejects.toThrow(/no Pathao Store ID/);
      expect(client.createConsignment).not.toHaveBeenCalled();
      expect(db._shipments).toHaveLength(0);
   });
});
