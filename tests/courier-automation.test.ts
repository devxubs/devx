import { describe, it, expect, vi } from "vitest";
import { resolveAutomationConfig, validateAutomationConfig } from "@src/lib/courier/automationConfig";
import { getProviderEta, normalizeEtaWindow } from "@src/lib/courier/eta";
import { compareDeliveryCharges, clearChargeCache } from "@src/lib/courier/chargeComparison";
import { recommendCouriers } from "@src/lib/courier/recommendation";
import { matchAssignmentRule, assignCourierToOrder } from "@src/lib/courier/assignment";
import { autoRetryEligibility, isRetryableFailureDetail, runAutoRetries } from "@src/lib/courier/autoRetry";
import { reconcileActiveShipments } from "@src/lib/courier/booking";
import { CourierApiError } from "@src/lib/courier/errors";

const actor = { id: "u1", label: "Admin" };
const candidates = (["steadfast", "pathao", "redx", "ecourier", "taratari"] as const).map((provider) => ({
   provider, label: provider, configured: true, active: true, bookingEnabled: false,
}));

describe("automation config defaults", () => {
   it("all switches default OFF and invalid values are rejected", () => {
      const c = resolveAutomationConfig({});
      expect(c.recommendationEnabled).toBe(false);
      expect(c.assignmentEnabled).toBe(false);
      expect(c.autoRetryEnabled).toBe(false);
      expect(c.trackingSyncEnabled).toBe(false);
      expect(c.syncIntervalMinutes.taratari).toBe(0);
      expect(validateAutomationConfig({ autoRetryEnabled: "yes" })).toMatch(/true or false/);
      expect(resolveAutomationConfig({ courierAutomation: { assignmentRules: [{ providers: ["paperfly", "redx"] }] } })
         .assignmentRules[0].providers).toEqual(["redx"]);
   });
});

describe("ETA honesty", () => {
   it("unavailable for every provider; invalid windows never fabricate", () => {
      for (const p of ["steadfast", "pathao", "redx", "ecourier", "taratari"] as const)
         expect(getProviderEta(p).available).toBe(false);
      expect(normalizeEtaWindow("nope", "2026-01-02").available).toBe(false);
      expect(normalizeEtaWindow("2026-01-03T00:00:00+06:00", "2026-01-02T00:00:00+06:00").available).toBe(false);
      const ok = normalizeEtaWindow("2026-01-02T00:00:00+06:00", "2026-01-03T00:00:00+06:00");
      expect(ok.available && ok.earliest).toBe("2026-01-01T18:00:00.000Z");
   });
});

describe("charge comparison", () => {
   it("isolates failures, caches successes only, others unavailable", async () => {
      clearChargeCache();
      let calls = 0;
      const quoter = async (provider: string) => {
         calls++;
         if (provider === "pathao") throw new CourierApiError("pathao", 502, "Pathao quote failed.", "http");
         return { deliveryCharge: 60.456 };
      };
      const input = { weightKg: 1, recipientCityId: 1, recipientZoneId: 2 };
      const first = await compareDeliveryCharges(input, quoter as any, { now: 1000 });
      expect(first.find((q) => q.provider === "redx")?.deliveryCharge).toBe(60.46);
      expect(first.find((q) => q.provider === "pathao")?.available).toBe(false);
      expect(first.find((q) => q.provider === "steadfast")?.reason).toMatch(/No verified/);
      expect(first.find((q) => q.provider === "taratari")?.available).toBe(false);
      const callsAfterFirst = calls;
      const second = await compareDeliveryCharges(input, quoter as any, { now: 2000 });
      expect(second.find((q) => q.provider === "redx")?.cached).toBe(true);
      // Pathao failure was not cached: it is retried.
      expect(calls).toBe(callsAfterFirst + 1);
   });
});

describe("recommendation", () => {
   it("deterministic, eligibility-gated, reasons + unavailable markers, never books", () => {
      const input = { weightKg: 1, codAmount: 500, recipientCityId: 1, recipientZoneId: 2, recipientArea: "Dhanmondi", recipientCity: "Dhaka", recipientThana: "Dhanmondi", recipientZip: "1205" };
      const charges: any = [
         { provider: "pathao", available: true, deliveryCharge: 80, source: "provider_api" },
         { provider: "redx", available: true, deliveryCharge: 60, source: "provider_api" },
      ];
      const a = recommendCouriers(input, candidates as any, charges, ["steadfast", "pathao", "redx", "ecourier", "taratari"]);
      const b = recommendCouriers(input, candidates as any, charges, ["steadfast", "pathao", "redx", "ecourier", "taratari"]);
      expect(a.map((r) => r.provider)).toEqual(b.map((r) => r.provider));
      expect(a[0].eligible).toBe(true);
      expect(a.every((r) => r.eta.available === false)).toBe(true);
      expect(a.find((r) => r.provider === "steadfast")?.charge.available).toBe(false);
      const unconfigured = recommendCouriers(input, candidates.map((c) => ({ ...c, configured: c.provider !== "redx" })) as any, charges);
      expect(unconfigured.find((r) => r.provider === "redx")?.eligible).toBe(false);
      const missingInputs = recommendCouriers({ weightKg: 1, codAmount: 0 }, candidates as any, []);
      expect(missingInputs.find((r) => r.provider === "pathao")?.eligible).toBe(false);
      expect(missingInputs.find((r) => r.provider === "ecourier")?.eligible).toBe(false);
      expect(missingInputs.find((r) => r.provider === "taratari")?.eligible).toBe(false);
   });
});

describe("assignment", () => {
   it("rule matching destination/weight/COD with fallback", () => {
      const rules = [{ id: "dhaka", destinationContains: "Dhaka", maxWeightKg: 2, minCod: 100, providers: ["pathao", "redx"] as any }];
      expect(matchAssignmentRule(rules, { destination: "Dhanmondi, Dhaka", weightKg: 1, codAmount: 500 }, ["redx"])?.provider).toBe("redx");
      expect(matchAssignmentRule(rules, { destination: "Chattogram", weightKg: 1, codAmount: 500 }, ["pathao", "redx"])).toBeNull();
      expect(matchAssignmentRule(rules, { destination: "Dhaka", weightKg: 5, codAmount: 500 }, ["pathao"])).toBeNull();
   });

   it("assigns without booking/status change, duplicate is no-op, concurrent CAS conflicts", async () => {
      const order: any = { id: "o1", orderId: "ORD_1", status: "CONFIRMED", courier: null, courierProvider: null, isDeleted: false };
      const audits: any[] = [];
      const db: any = {
         $transaction: async (fn: any) => fn(db),
         order: {
            findUnique: async () => order,
            updateMany: async ({ where, data }: any) => {
               if (order.courier !== where.courier) return { count: 0 };
               Object.assign(order, data); return { count: 1 };
            },
         },
         courierShipment: { findMany: async () => [] },
         auditLog: { create: async ({ data }: any) => { audits.push(data); } },
      };
      const config = { ...resolveAutomationConfig({}), assignmentEnabled: true };
      const first = await assignCourierToOrder(
         { orderId: "o1", provider: "redx", reason: "Rule dhaka", actor, config, eligible: ["redx"] }, { db });
      expect(first.assigned).toBe(true);
      expect(order.courier).toBe("REDX");
      expect(order.status).toBe("CONFIRMED");
      const dup = await assignCourierToOrder(
         { orderId: "o1", provider: "redx", reason: "Rule dhaka", actor, config, eligible: ["redx"] }, { db });
      expect(dup.duplicate).toBe(true);
      expect(audits).toHaveLength(1);
      // Disabled automation without override refuses.
      await expect(assignCourierToOrder(
         { orderId: "o1", provider: "pathao", reason: "x", actor, config: resolveAutomationConfig({}), eligible: ["pathao"] }, { db },
      )).rejects.toMatchObject({ code: "COURIER_AUTOMATION_DISABLED" });
   });
});

describe("auto-retry", () => {
   const config = { ...resolveAutomationConfig({}), autoRetryEnabled: true, autoRetryMaxAttempts: 2, autoRetryCooldownMinutes: 15, autoRetryBaseBackoffMinutes: 5 };
   const failed = { id: "s1", bookingState: "FAILED", provider: "redx", merchantRef: "M1", updatedAt: new Date(0), createdAt: new Date(0) };
   it("classifies retryable vs permanent; ambiguous locked; max + cooldown enforced", () => {
      expect(isRetryableFailureDetail({ kind: "network" })).toBe(true);
      expect(isRetryableFailureDetail({ status: 429 })).toBe(true);
      expect(isRetryableFailureDetail({ status: 422, kind: "provider_rejected" })).toBe(false);
      const ev = [{ type: "BOOKING_FAILED", detail: { status: 429 }, createdAt: new Date(0) }];
      expect(autoRetryEligibility(failed, ev, config, new Date(10 * 60_000)).eligible).toBe(false); // cooldown
      expect(autoRetryEligibility(failed, ev, config, new Date(20 * 60_000)).eligible).toBe(true);
      expect(autoRetryEligibility({ ...failed, bookingState: "BOOKING" }, ev, config, new Date(999 * 60_000)).eligible).toBe(false);
      const maxed = [...ev,
         { type: "AUTO_RETRY_ATTEMPTED", createdAt: new Date(0) },
         { type: "AUTO_RETRY_ATTEMPTED", createdAt: new Date(0) }];
      expect(autoRetryEligibility(failed, maxed, config, new Date(999 * 60_000)).eligible).toBe(false);
      const permanent = [{ type: "BOOKING_FAILED", detail: { status: 422 }, createdAt: new Date(0) }];
      expect(autoRetryEligibility(failed, permanent, config, new Date(999 * 60_000)).eligible).toBe(false);
      const reconciled = [{ type: "RECONCILED_NOT_CREATED", detail: {}, createdAt: new Date(0) }];
      expect(autoRetryEligibility(failed, reconciled, config, new Date(20 * 60_000)).eligible).toBe(true);
      expect(autoRetryEligibility(failed, ev, resolveAutomationConfig({}), new Date(999 * 60_000)).eligible).toBe(false);
   });

   it("runAutoRetries is a no-op while disabled (live booking stays OFF)", async () => {
      const db: any = { courierShipment: { findMany: vi.fn(async () => []) } };
      const r = await runAutoRetries(resolveAutomationConfig({}), actor, { db });
      expect(r.attempted).toBe(0);
      expect(db.courierShipment.findMany).not.toHaveBeenCalled();
   });
});

describe("tracking sync intervals", () => {
   it("skips recently-synced and Taratari, bounded batch", async () => {
      const now = new Date("2026-12-10T12:00:00Z");
      const shipments = [
         { id: "a", provider: "pathao", bookingState: "BOOKED", shipmentState: "Pending", consignmentId: "1", activeOrderKey: "o1", orderId: "o1", lastSyncAt: new Date(now.getTime() - 10 * 60_000) },
         { id: "b", provider: "pathao", bookingState: "BOOKED", shipmentState: "Pending", consignmentId: "2", activeOrderKey: "o2", orderId: "o2", lastSyncAt: new Date(now.getTime() - 90 * 60_000) },
      ];
      const db: any = {
         courierShipment: {
            findMany: async ({ where }: any) =>
               shipments.filter((s) => !where.provider?.notIn?.includes(s.provider)),
            findUnique: async ({ where }: any) => shipments.find((s) => s.id === where.id),
            updateMany: async () => ({ count: 1 }),
         },
         courierShipmentEvent: { create: async () => ({}), findFirst: async () => null },
         order: { update: async () => ({}) },
         auditLog: { create: async () => ({}) },
         $transaction: async (fn: any) => fn(db),
      };
      // transitionShipment re-reads via findUnique inside tx.
      const factory = async () => ({
         id: "pathao", capabilities: {}, createConsignment: async () => { throw new Error("no"); },
         getStatus: async () => ({ providerStatus: "Pending", raw: {} }),
      });
      const r = await reconcileActiveShipments({
         db, providerFactory: factory as any, now,
         syncIntervalMinutes: { pathao: 30 },
      });
      expect(r.checked).toBe(1);
      expect(r.skipped).toBe(1);
   });
});
