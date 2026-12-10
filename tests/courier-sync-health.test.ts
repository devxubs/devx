import { describe, it, expect } from "vitest";
import {
   buildSyncHealth,
   webhookDeadLetters,
} from "@src/lib/courier/syncHealth";
import {
   processSteadfastWebhook,
   recordWebhookOutcome,
} from "@src/lib/courier/webhook";
import { refreshShipment } from "@src/lib/courier/booking";

// Phase 5 Batch C: sync health from actual records only,
// webhook dead-letter visibility, safe recovery (refresh /
// reconcile — never payload replay), ambiguous locks intact.

const NOW = new Date("2026-12-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

function shipment(over: any = {}) {
   return {
      id: "s1", provider: "steadfast", bookingState: "BOOKED",
      shipmentState: "In Courier", lastSyncAt: hoursAgo(1),
      createdAt: hoursAgo(50), events: [], ...over,
   };
}

describe("sync health calculations", () => {
   it("derives success/failure/stale/pending from records", () => {
      const health = buildSyncHealth({
         now: NOW,
         configured: { steadfast: true, pathao: false },
         webhookConfigured: { steadfast: true },
         shipments: [
            shipment({
               events: [
                  { id: "e1", type: "WEBHOOK", createdAt: hoursAgo(2) },
                  { id: "e2", type: "WEBHOOK_DUPLICATE", createdAt: hoursAgo(1) },
                  { id: "e3", type: "SYNC_FAILED", createdAt: hoursAgo(0.5), detail: { error: "timeout" } },
               ],
            }),
            shipment({ id: "s2", lastSyncAt: hoursAgo(30) }), // stale >24h
            shipment({ id: "s3", bookingState: "BOOKING", lastSyncAt: null }),
         ],
         webhookAudit: [
            { provider: "steadfast", outcome: "rejected_auth", consignmentId: null, createdAt: hoursAgo(3).toISOString() },
            { provider: "steadfast", outcome: "processing_failed", consignmentId: "C9", createdAt: hoursAgo(1).toISOString() },
         ],
      });
      const sf = health.find((h) => h.provider === "steadfast")!;
      expect(sf.syncState).toBe("configured");
      expect(sf.lastSuccessfulSyncAt).toBe(hoursAgo(1).toISOString());
      expect(sf.lastFailedSyncAt).toBe(hoursAgo(0.5).toISOString());
      expect(sf.lastSyncFailure).toBe("timeout");
      expect(sf.staleShipments).toBe(1);
      expect(sf.pendingSync).toBe(1);
      expect(sf.ambiguousShipments).toBe(1);
      expect(sf.webhook).toMatchObject({
         received: 2, duplicates: 1, rejected: 1, failed: 1,
      });
   });

   it("distinguishes unsupported / not-configured / polling honestly", () => {
      const health = buildSyncHealth({
         now: NOW, configured: {}, webhookConfigured: {},
         shipments: [shipment({ provider: "taratari", lastSyncAt: null })],
      });
      const taratari = health.find((h) => h.provider === "taratari")!;
      expect(taratari.syncState).toBe("unsupported");
      expect(taratari.trackingSupported).toBe(false);
      expect(taratari.webhook).toBeNull();
      expect(taratari.lastSuccessfulSyncAt).toBeNull();
      expect(taratari.staleShipments).toBe(0);
      const pathao = health.find((h) => h.provider === "pathao")!;
      expect(pathao.syncState).toBe("not_configured");
      expect(pathao.webhookSupported).toBe(false); // panel-gated, unverified
      expect(pathao.pollingSupported).toBe(true);
      expect(pathao.webhook).toBeNull();
      const ecourier = health.find((h) => h.provider === "ecourier")!;
      expect(ecourier.webhookSupported).toBe(false);
      expect(ecourier.pollingSupported).toBe(true);
   });

   it("dead letters are sanitized, bounded and newest first", () => {
      const letters = webhookDeadLetters([
         { provider: "redx", outcome: "unknown_shipment", consignmentId: "X".repeat(100), createdAt: hoursAgo(5).toISOString() },
         { provider: "steadfast", outcome: "processing_failed", consignmentId: "C1", createdAt: hoursAgo(1).toISOString() },
      ]);
      expect(letters[0].provider).toBe("steadfast");
      expect(letters[1].consignmentId).toHaveLength(64);
      expect(Object.keys(letters[0]).sort()).toEqual(
         ["consignmentId", "createdAt", "outcome", "provider"],
      );
   });
});

function fakeDb() {
   const shipmentRow: any = {
      id: "ship-1", orderId: "order-1", provider: "steadfast",
      merchantRef: "ORD_12", consignmentId: "1424107",
      bookingState: "BOOKED", shipmentState: "Pending",
      providerStatus: "in_review", activeOrderKey: "order-1",
      lastSyncAt: null, bookedAt: new Date(),
   };
   const events: any[] = [];
   const audits: any[] = [];
   let seq = 0;
   const db: any = {
      _shipment: shipmentRow, _events: events, _audits: audits,
      courierShipment: {
         findFirst: async ({ where }: any) =>
            where.consignmentId === shipmentRow.consignmentId ? shipmentRow : null,
         findUnique: async () => shipmentRow,
         updateMany: async ({ where, data }: any) => {
            if (where.bookingState && shipmentRow.bookingState !== where.bookingState)
               return { count: 0 };
            if ("shipmentState" in where &&
                (shipmentRow.shipmentState ?? null) !== where.shipmentState)
               return { count: 0 };
            Object.assign(shipmentRow, data);
            return { count: 1 };
         },
      },
      courierShipmentEvent: {
         findFirst: async ({ where }: any) =>
            [...events].reverse().find((e) => e.type === where.type) ?? null,
         findMany: async ({ where, take }: any) => [...events].reverse().filter((e) => e.type === where.type).slice(0, take ?? 50),
         create: async ({ data }: any) => {
            const row = { id: `e${++seq}`, createdAt: new Date(), ...data };
            events.push(row); return row;
         },
         update: async ({ where, data }: any) => {
            const row = events.find((e) => e.id === where.id);
            Object.assign(row, data); return row;
         },
      },
      auditLog: {
         create: async ({ data }: any) => { audits.push(data); return data; },
      },
      order: { update: async () => ({}) },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}

describe("webhook visibility and dedup", () => {
   it("duplicate delivery is recorded without re-applying state", async () => {
      const db = fakeDb();
      const payload = {
         consignmentId: "1424107", invoice: "ORD_12",
         status: "delivered", updatedAt: "2026-12-10T10:00:00Z",
      };
      const first = await processSteadfastWebhook(payload, db);
      expect(first.outcome).toBe("applied");
      const stateAfter = db._shipment.shipmentState;
      const second = await processSteadfastWebhook(payload, db);
      expect(second.outcome).toBe("duplicate");
      expect(db._shipment.shipmentState).toBe(stateAfter);
      expect(db._events.filter((e: any) => e.type === "WEBHOOK_DUPLICATE"))
         .toHaveLength(1);
      expect(db._events.filter((e: any) => e.type === "WEBHOOK"))
         .toHaveLength(1);
   });

   it("unknown shipment and rejected outcomes go to dead-letter audit, no payload stored", async () => {
      const db = fakeDb();
      const result = await processSteadfastWebhook(
         { consignmentId: "nope", invoice: null, status: "delivered", updatedAt: null },
         db,
      );
      expect(result.outcome).toBe("unknown_shipment");
      await recordWebhookOutcome(db, "steadfast", "rejected_auth");
      expect(db._audits).toHaveLength(2);
      expect(JSON.stringify(db._audits)).not.toMatch(/token|payload|secret/i);
      expect(db._audits[0].changes).toEqual({
         provider: "steadfast", outcome: "unknown_shipment",
      });
   });
});

describe("reconciliation safety", () => {
   it("failed refresh records SYNC_FAILED and leaves state/lock untouched", async () => {
      const db = fakeDb();
      await expect(
         refreshShipment("ship-1", { id: null, label: "test" }, {
            db,
            providerFactory: async () => ({
               getStatus: async () => { throw new Error("boom secret-token-value"); },
            }) as any,
         }),
      ).rejects.toThrow();
      expect(db._shipment.shipmentState).toBe("Pending");
      expect(db._shipment.activeOrderKey).toBe("order-1");
      const failed = db._events.filter((e: any) => e.type === "SYNC_FAILED");
      expect(failed).toHaveLength(1);
      // Unknown errors are not echoed verbatim into the record.
      expect(failed[0].detail.error).toBe("Status sync failed.");
   });

   it("ambiguous BOOKING shipment cannot be refreshed (lock held)", async () => {
      const db = fakeDb();
      db._shipment.bookingState = "BOOKING";
      await expect(
         refreshShipment("ship-1", { id: null, label: "test" }, {
            db,
            providerFactory: async () => ({
               getStatus: async () => ({ providerStatus: "delivered" }),
            }) as any,
         }),
      ).rejects.toMatchObject({ code: "COURIER_REFRESH_NOT_ELIGIBLE" });
      expect(db._shipment.bookingState).toBe("BOOKING");
   });
});
