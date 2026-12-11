import { describe, it, expect, vi } from "vitest";
import { preserveCourierCustomConfig } from "@src/lib/courier/settingsGuard";
import {
   activeApiAdapterIds, hasActiveApiProvider, validateProviderInput,
} from "@src/lib/courier/providers";
import {
   acquireReconcileLock, applyProviderStatus, bookShipment,
   reconcileActiveShipments,
} from "@src/lib/courier/booking";
import { parseRedxWebhook, parseSteadfastWebhook, processSteadfastWebhook } from "@src/lib/courier/webhook";
import { runAutoRetries } from "@src/lib/courier/autoRetry";
import { resolveAutomationConfig } from "@src/lib/courier/automationConfig";
import {
   compareDeliveryCharges, clearChargeCache, CHARGE_CACHE_MAX_ENTRIES,
} from "@src/lib/courier/chargeComparison";
import { isBlockedIp } from "@src/lib/courier/outbound";
import { buildTrackingUrl } from "@src/lib/courier/shipmentView";
import { codRowsToCsv } from "@src/lib/courier/codAnalytics";

const switchesOn = {
   globalEnabled: true,
   providerEnabled: {
      steadfast: true, pathao: true, redx: true, ecourier: true, taratari: true,
   },
};

describe("Phase 8.1 settings preservation", () => {
   const stored = {
      courierLiveBookingEnabled: true,
      courierBookingEnabledSteadfast: true,
      courierAutomation: { autoRetryEnabled: true },
      courierReconcileLock: { owner: "o1", expiresAt: 999 },
      other: 1,
   };
   it("partial admin save preserves switches/automation/lock", () => {
      const incoming: any = { storeName: "x" };
      preserveCourierCustomConfig(stored, incoming, true);
      expect(incoming.courierLiveBookingEnabled).toBe(true);
      expect(incoming.courierAutomation).toEqual({ autoRetryEnabled: true });
      expect(incoming.courierReconcileLock).toEqual(stored.courierReconcileLock);
   });
   it("admin explicitly sending a key wins; lock never client-owned", () => {
      const incoming: any = {
         courierLiveBookingEnabled: false,
         courierReconcileLock: { owner: "evil", expiresAt: 1 },
      };
      preserveCourierCustomConfig(stored, incoming, true);
      expect(incoming.courierLiveBookingEnabled).toBe(false);
      expect(incoming.courierReconcileLock.owner).toBe("o1");
   });
   it("non-admin supplied values are replaced by stored / dropped", () => {
      const incoming: any = { courierLiveBookingEnabled: false };
      preserveCourierCustomConfig(stored, incoming, false);
      expect(incoming.courierLiveBookingEnabled).toBe(true);
      const fresh: any = { courierLiveBookingEnabled: true, courierReconcileLock: {} };
      preserveCourierCustomConfig(null, fresh, false);
      expect(fresh).toEqual({});
   });
});

describe("Phase 8.2 active API provider required", () => {
   it("helpers fail closed and only count active API rows", async () => {
      const db = {
         courierProvider: {
            findMany: async () => [{ adapterId: "pathao" }, { adapterId: "paperfly" }],
            findFirst: async () => null,
         },
      };
      expect([...(await activeApiAdapterIds(db))]).toEqual(["pathao"]);
      expect(await hasActiveApiProvider(db, "pathao")).toBe(false);
      const broken = { courierProvider: { findMany: async () => { throw new Error("x"); } } };
      expect((await activeApiAdapterIds(broken)).size).toBe(0);
      expect(await hasActiveApiProvider({}, "pathao")).toBe(false);
   });
   it("env-only booking is rejected before any provider call", async () => {
      const db: any = {
         courierShipment: { findUnique: async () => null },
         storeSetting: { findUnique: async () => ({ customConfig: {} }) },
         courierProvider: { findFirst: async () => null },
      };
      await expect(bookShipment(
         {
            orderId: "o1", provider: "steadfast", idempotencyKey: "k1",
            actor: { id: "u", label: "A" }, actorIsAdmin: true,
         } as any,
         {
            db, switches: switchesOn,
            configuredProviders: ["steadfast"] as any, verifiedProviders: ["steadfast"] as any,
            providerFactory: async () => { throw new Error("must not be called"); },
         },
      )).rejects.toMatchObject({ code: "COURIER_PROVIDER_NOT_ACTIVE" });
   });
});

describe("Phase 8.3 reconcile lock missing row", () => {
   it("upserts the singleton and retries instead of skipping forever", async () => {
      let calls = 0;
      let row: any = null;
      const db: any = {
         $executeRaw: vi.fn(async () => (++calls === 1 ? 0 : 1)),
         storeSetting: {
            findUnique: async () => row,
            upsert: async () => { row = { id: "default" }; return row; },
         },
      };
      expect(await acquireReconcileLock(db, "owner-1")).toBe("owner-1");
      expect(calls).toBe(2);
   });
   it("reports missing row when it cannot be created", async () => {
      const db: any = {
         $executeRaw: vi.fn(async () => 0),
         storeSetting: { findUnique: async () => null },
      };
      await expect(acquireReconcileLock(db, "o")).rejects.toMatchObject({
         code: "COURIER_SETTINGS_ROW_MISSING",
      });
   });
});

describe("Phase 8.4 webhook caps, dedup, non-applied status", () => {
   it("caps consignment/invoice/updatedAt lengths", () => {
      expect(parseSteadfastWebhook({
         consignment_id: "x".repeat(65), status: "delivered",
      })).toBeNull();
      expect(parseSteadfastWebhook({
         consignment_id: "1", status: "delivered", invoice: "x".repeat(101),
      })).toBeNull();
      expect(parseSteadfastWebhook({
         consignment_id: "1", status: "delivered", updated_at: "x".repeat(65),
      })).toBeNull();
      expect(parseRedxWebhook({
         tracking_number: "x".repeat(65), status: "delivered",
      })).toBeNull();
      expect(parseRedxWebhook({
         tracking_number: "1", status: "delivered", timestamp: "x".repeat(65),
      })).toBeNull();
   });

   function fakeDb() {
      const shipment: any = {
         id: "s1", orderId: "o1", provider: "steadfast",
         merchantRef: "ORD_1", consignmentId: "C1", trackingCode: "T1",
         bookingState: "BOOKED", shipmentState: "Delivered",
         providerStatus: "delivered", activeOrderKey: null,
         lastSyncAt: new Date("2026-12-01T00:00:00Z"),
      };
      const events: any[] = [];
      let seq = 0;
      const db: any = {
         _shipment: shipment, _events: events,
         courierShipment: {
            findFirst: async () => shipment,
            findUnique: async () => shipment,
            updateMany: async ({ data }: any) => {
               Object.assign(shipment, data); return { count: 1 };
            },
         },
         courierShipmentEvent: {
            create: async ({ data }: any) => {
               const row = { id: `e${++seq}`, createdAt: new Date(), ...data };
               events.push(row); return row;
            },
            findFirst: async ({ where }: any) =>
               [...events].reverse().find((e) => e.type === where.type) ?? null,
            findMany: async ({ where, take }: any) =>
               [...events].reverse()
                  .filter((e) => e.type === where.type)
                  .slice(0, take ?? 50),
            update: async ({ where, data }: any) => {
               const row = events.find((e) => e.id === where.id);
               Object.assign(row, data); return row;
            },
         },
         order: { update: async () => ({}) },
         auditLog: { create: async () => ({}) },
         $transaction: async (fn: any) => fn(db),
      };
      return db;
   }

   it("terminal-stale webhook does not overwrite providerStatus/lastSyncAt", async () => {
      const db = fakeDb();
      const before = db._shipment.lastSyncAt;
      const res = await processSteadfastWebhook(
         { consignmentId: "C1", invoice: "ORD_1", status: "pending", updatedAt: "t1" },
         db,
      );
      expect(res.outcome).toBe("recorded");
      expect(db._shipment.providerStatus).toBe("delivered");
      expect(db._shipment.lastSyncAt).toBe(before);
   });

   it("unknown status is event-only", async () => {
      const db = fakeDb();
      db._shipment.shipmentState = "Pending";
      db._shipment.providerStatus = "in_review";
      await applyProviderStatus(db, db._shipment, "totally_unknown", { id: null, label: "x" });
      expect(db._shipment.providerStatus).toBe("in_review");
      expect(db._events).toHaveLength(1);
   });

   it("dedup searches beyond the latest webhook event", async () => {
      const db = fakeDb();
      db._shipment.shipmentState = "Pending";
      const payload = { consignmentId: "C1", invoice: "ORD_1", status: "in_transit", updatedAt: "t1" };
      await processSteadfastWebhook(payload, db);
      await processSteadfastWebhook(
         { ...payload, status: "hold", updatedAt: "t2" }, db,
      );
      const replay = await processSteadfastWebhook(payload, db);
      expect(replay.outcome).toBe("duplicate");
   });
});

describe("Phase 8.5 anti-starvation scans", () => {
   it("reconcile scans past interval-ineligible shipments", async () => {
      const now = new Date("2026-12-10T12:00:00Z");
      const mk = (id: string, lastSyncAt: Date) => ({
         id, provider: "pathao", bookingState: "BOOKED",
         shipmentState: "Pending", consignmentId: id,
         activeOrderKey: id, lastSyncAt, providerStatus: "pending",
      });
      const rows = [
         mk("recent-1", now), mk("recent-2", now),
         mk("due-1", new Date(now.getTime() - 3600_000)),
      ];
      const db: any = {
         courierShipment: {
            findMany: async ({ take }: any) => rows.slice(0, take),
            findUnique: async ({ where }: any) => rows.find((r) => r.id === where.id),
            updateMany: async ({ where, data }: any) => {
               Object.assign(rows.find((r) => r.id === where.id) as any, data);
               return { count: 1 };
            },
         },
         courierShipmentEvent: {
            create: async () => ({}),
            findFirst: async () => null,
         },
         order: { update: async () => ({}) },
         auditLog: { create: async () => ({}) },
         $transaction: async (fn: any) => fn(db),
      };
      const client = { getStatus: vi.fn(async () => ({ providerStatus: "delivered" })) };
      const result = await reconcileActiveShipments({
         db, batchSize: 1, now,
         syncIntervalMinutes: { pathao: 30 },
         providerFactory: async () => client as any,
      });
      expect(result.checked).toBe(1);
      expect(client.getStatus).toHaveBeenCalledWith("due-1");
      expect(result.scanned).toBe(3);
   });

   it("auto-retry scans past ineligible FAILED rows", async () => {
      const config = {
         ...resolveAutomationConfig({}),
         autoRetryEnabled: true, autoRetryMaxAttempts: 3,
         autoRetryBaseBackoffMinutes: 0, autoRetryCooldownMinutes: 0,
      };
      const failed = [
         { id: "bad-1", bookingState: "FAILED", provider: "steadfast", merchantRef: "ORD_1", updatedAt: new Date(0), createdAt: new Date(0) },
         { id: "bad-2", bookingState: "FAILED", provider: "steadfast", merchantRef: "ORD_2", updatedAt: new Date(0), createdAt: new Date(0) },
         { id: "good", bookingState: "FAILED", provider: "steadfast", merchantRef: "ORD_3", updatedAt: new Date(0), createdAt: new Date(0) },
      ];
      const events: any[] = [
         { shipmentId: "good", type: "BOOKING_FAILED", detail: { kind: "network" }, createdAt: new Date(0) },
      ];
      const db: any = {
         courierShipment: {
            findMany: async ({ take }: any) => failed.slice(0, take),
            // retryShipment path is exercised via its CAS claim;
            // make it fail fast with a conflict-free error surface:
            findUnique: async () => null,
         },
         courierShipmentEvent: {
            findMany: async ({ where }: any) =>
               events.filter((e) => e.shipmentId === where.shipmentId),
            create: async ({ data }: any) => { events.push(data); return data; },
         },
         auditLog: { create: async () => ({}) },
      };
      const result = await runAutoRetries(config as any, { id: null, label: "x" }, { db, batchSize: 1 });
      // The eligible row behind two ineligible rows was attempted.
      expect(result.attempted).toBe(1);
      expect(result.checked).toBe(3);
      expect(result.scanned).toBe(3);
   });

   it("COD CSV carries a truncation warning row only when truncated", () => {
      expect(codRowsToCsv([], { scanTruncated: true })).toMatch(/WARNING: scan truncated/);
      expect(codRowsToCsv([])).not.toMatch(/WARNING/);
   });
});

describe("Phase 8.6 charge cache bounds and scope", () => {
   it("scope separates accounts; cache evicts past the bound", async () => {
      clearChargeCache();
      let calls = 0;
      const quoter = async () => ({ deliveryCharge: 50 + ++calls });
      const input = { weightKg: 1, recipientCityId: 1, recipientZoneId: 2 };
      const a = await compareDeliveryCharges(input, quoter as any, {
         configured: ["redx"], cacheScopes: { redx: "scope-a" },
      });
      const b = await compareDeliveryCharges(input, quoter as any, {
         configured: ["redx"], cacheScopes: { redx: "scope-b" },
      });
      expect(b.find((q) => q.provider === "redx")?.cached).toBeUndefined();
      expect(b.find((q) => q.provider === "redx")?.deliveryCharge)
         .not.toBe(a.find((q) => q.provider === "redx")?.deliveryCharge);
      const a2 = await compareDeliveryCharges(input, quoter as any, {
         configured: ["redx"], cacheScopes: { redx: "scope-a" },
      });
      expect(a2.find((q) => q.provider === "redx")?.cached).toBe(true);

      clearChargeCache();
      calls = 0;
      for (let i = 0; i < CHARGE_CACHE_MAX_ENTRIES + 5; i++) {
         await compareDeliveryCharges(
            { weightKg: 1, recipientCityId: i, recipientZoneId: 2 },
            quoter as any, { configured: ["redx"] },
         );
      }
      const callsAfterFill = calls;
      await compareDeliveryCharges(
         { weightKg: 1, recipientCityId: 0, recipientZoneId: 2 },
         quoter as any, { configured: ["redx"] },
      );
      expect(calls).toBe(callsAfterFill + 1); // oldest evicted
      const recent = await compareDeliveryCharges(
         { weightKg: 1, recipientCityId: CHARGE_CACHE_MAX_ENTRIES + 4, recipientZoneId: 2 },
         quoter as any, { configured: ["redx"] },
      );
      expect(recent.find((q) => q.provider === "redx")?.cached).toBe(true);
   });
});

describe("Phase 8.9 SSRF IPv6 and tracking URL", () => {
   it("rejects hex-mapped, Teredo, 6to4 and translation forms", () => {
      for (const ip of [
         "::ffff:7f00:1", "::ffff:a00:1", "::ffff:0:7f00:1",
         "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2002:7f00:1::1",
         "64:ff9b::7f00:1", "64:ff9b:1::a00:1", "fec0::1", "100::1",
         "::7f00:1",
      ]) {
         expect(isBlockedIp(ip), ip).toBe(true);
      }
      expect(isBlockedIp("::ffff:808:808")).toBe(false); // 8.8.8.8 mapped
      expect(isBlockedIp("2606:4700:4700::1111")).toBe(false);
   });
   it("tracking URL is https-only in builder and provider validation", () => {
      expect(buildTrackingUrl("http://t.example/{trackingId}", "T1")).toBeNull();
      expect(buildTrackingUrl("https://t.example/{trackingId}", "T1"))
         .toBe("https://t.example/T1");
      expect(validateProviderInput({
         name: "X", integrationType: "MANUAL",
         trackingUrlTemplate: "http://t.example/{trackingId}",
      }).ok).toBe(false);
      expect(validateProviderInput({
         name: "X", integrationType: "MANUAL",
         trackingUrlTemplate: "https://t.example/{trackingId}",
      }).ok).toBe(true);
   });
});
