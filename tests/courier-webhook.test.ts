import { describe, it, expect, vi } from "vitest";
import {
   parseSteadfastWebhook,
   processSteadfastWebhook,
   verifyWebhookToken,
} from "@src/lib/courier/webhook";
import {
   acquireReconcileLock,
   reconcileActiveShipments,
   releaseReconcileLock,
} from "@src/lib/courier/booking";

// Phase C3: webhook auth/validation/dedup/monotonic application
// and scheduled reconciliation, against an in-memory fake DB.

describe("webhook token verification", () => {
   it("accepts exact Bearer token only", () => {
      expect(verifyWebhookToken("Bearer s3cret", "s3cret")).toBe(true);
      expect(verifyWebhookToken("Bearer wrong", "s3cret")).toBe(false);
      expect(verifyWebhookToken(null, "s3cret")).toBe(false);
      expect(verifyWebhookToken("Bearer s3cret", undefined)).toBe(false);
      expect(verifyWebhookToken("s3cret", "s3cret")).toBe(false);
   });

   it("payload validation rejects malformed bodies", () => {
      expect(parseSteadfastWebhook(null)).toBeNull();
      expect(parseSteadfastWebhook({ status: "delivered" })).toBeNull();
      expect(
         parseSteadfastWebhook({ consignment_id: 123, status: "delivered" }),
      ).toEqual({
         consignmentId: "123",
         invoice: null,
         status: "delivered",
         updatedAt: null,
      });
   });
});

function fakeDb() {
   const shipment: any = {
      id: "ship-1",
      orderId: "order-1",
      provider: "steadfast",
      merchantRef: "ORD_12",
      consignmentId: "1424107",
      trackingCode: "T1",
      bookingState: "BOOKED",
      shipmentState: "Pending",
      providerStatus: "in_review",
      codAmount: 880,
      deliveryCharge: null,
      activeOrderKey: "order-1",
      attemptCount: 1,
      lastSyncAt: null,
      bookedAt: new Date(),
   };
   const events: any[] = [];
   let seq = 0;
   const db: any = {
      _shipment: shipment,
      _events: events,
      courierShipment: {
         findFirst: async ({ where }: any) =>
            where.consignmentId === shipment.consignmentId ? shipment : null,
         findUnique: async () => shipment,
         findMany: async () => [shipment],
         updateMany: async ({ where, data }: any) => {
            if (
               where.bookingState &&
               shipment.bookingState !== where.bookingState
            )
               return { count: 0 };
            if (
               "shipmentState" in where &&
               (shipment.shipmentState ?? null) !== where.shipmentState
            )
               return { count: 0 };
            Object.assign(shipment, data);
            return { count: 1 };
         },
      },
      courierShipmentEvent: {
         create: async ({ data }: any) => {
            const row = { id: `e${++seq}`, createdAt: new Date(), ...data };
            events.push(row);
            return row;
         },
         findFirst: async ({ where }: any) =>
            [...events]
               .reverse()
               .find(
                  (e) => e.shipmentId === where.shipmentId && e.type === where.type,
               ) ?? null,
         findMany: async ({ where, take }: any) =>
            [...events]
               .reverse()
               .filter(
                  (e) => e.shipmentId === where.shipmentId && e.type === where.type,
               )
               .slice(0, take ?? 50),
         update: async ({ where, data }: any) => {
            const row = events.find((e) => e.id === where.id);
            Object.assign(row, data);
            return row;
         },
      },
      order: { update: async () => ({}) },
      auditLog: { create: async () => ({}) },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}

describe("steadfast webhook processing", () => {
   it("applies status, deduplicates replay, never regresses terminal", async () => {
      const db = fakeDb();
      const payload = {
         consignmentId: "1424107",
         invoice: "ORD_12",
         status: "delivered",
         updatedAt: "2026-12-08T10:00:00Z",
      };
      const first = await processSteadfastWebhook(payload, db);
      expect(first.outcome).toBe("applied");
      expect(db._shipment.shipmentState).toBe("Delivered");
      expect(db._shipment.activeOrderKey).toBeNull();

      const replay = await processSteadfastWebhook(payload, db);
      expect(replay.outcome).toBe("duplicate");

      const late = await processSteadfastWebhook(
         { ...payload, status: "pending", updatedAt: "2026-12-08T09:00:00Z" },
         db,
      );
      expect(late.outcome).toBe("recorded");
      expect(db._shipment.shipmentState).toBe("Delivered");
   });

   it("unknown shipment and invoice mismatch rejected", async () => {
      const db = fakeDb();
      expect(
         (
            await processSteadfastWebhook(
               {
                  consignmentId: "nope",
                  invoice: null,
                  status: "delivered",
                  updatedAt: null,
               },
               db,
            )
         ).outcome,
      ).toBe("unknown_shipment");
      expect(
         (
            await processSteadfastWebhook(
               {
                  consignmentId: "1424107",
                  invoice: "ORD_OTHER",
                  status: "delivered",
                  updatedAt: null,
               },
               db,
            )
         ).outcome,
      ).toBe("unknown_shipment");
   });
});

describe("scheduled reconciliation", () => {
   it("refreshes bounded active batch, isolates failures", async () => {
      const db = fakeDb();
      const client = {
         id: "steadfast",
         getStatus: vi.fn(async () => ({
            providerStatus: "in_transit",
            raw: {},
         })),
      };
      const result = await reconcileActiveShipments({
         db,
         providerFactory: async () => client as any,
      });
      expect(result).toEqual({
         checked: 1, updated: 1, failed: 0, skipped: 0,
         scanned: 1, scanTruncated: false,
      });
      expect(db._shipment.shipmentState).toBe("In Courier");
   });
});

describe("distributed reconcile lock", () => {
   it("acquire returns owner only when CAS affects one row", async () => {
      const db = { $executeRaw: vi.fn(async () => 1) };
      expect(await acquireReconcileLock(db, "owner-1")).toBe("owner-1");
      const blocked = { $executeRaw: vi.fn(async () => 0) };
      expect(await acquireReconcileLock(blocked, "owner-2")).toBeNull();
   });

   it("release issues owner-scoped removal", async () => {
      const db = { $executeRaw: vi.fn(async () => 1) };
      await releaseReconcileLock("owner-1", db);
      expect(db.$executeRaw).toHaveBeenCalledTimes(1);
   });
});
