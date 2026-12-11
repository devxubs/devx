import { describe, expect, it } from "vitest";
import { randomBytes } from "crypto";
import {
   computeVerificationFingerprint,
   isVerificationCurrent,
   verificationHmacKeyState,
} from "../src/lib/courier/verification";
import { getProviderVerificationState } from "../src/lib/courier/verificationState";
import { recordConnectionTestResult, serializeProvider } from "../src/lib/courier/providers";
import {
   courierEventForShipmentState,
   createCourierNotifier,
} from "../src/lib/courier/courierNotifications";
import { applyProviderStatus } from "../src/lib/courier/booking";
import { resolveNotificationPrefs, NOTIFICATION_EVENTS } from "../src/lib/notificationPrefs";

// Deferred Batch 2: configuration-bound verification fingerprint
// + courier notification producers. Isolated fakes only — no
// database, no real notifications, no real bookings.

const KEY = randomBytes(32).toString("base64");
const env = { COURIER_VERIFICATION_HMAC_KEY: KEY };
const config = {
   apiKey: "key-1", secretKey: "secret-1",
   baseUrl: "https://portal.packzy.com/api/v1",
};

describe("verification fingerprint", () => {
   it("identical configuration preserves verification", () => {
      const fp = computeVerificationFingerprint("steadfast", "environment", config, env);
      expect(fp).toBeTruthy();
      expect(computeVerificationFingerprint("steadfast", "environment", { ...config }, env)).toBe(fp);
      // Trailing slash / whitespace normalization.
      expect(computeVerificationFingerprint("steadfast", "environment",
         { ...config, baseUrl: config.baseUrl + "/", apiKey: " key-1 " }, env)).toBe(fp);
      expect(isVerificationCurrent({ lastTestOk: true, lastTestFingerprint: fp }, fp)).toBe(true);
   });

   it("any relevant configuration change invalidates", () => {
      const fp = computeVerificationFingerprint("steadfast", "environment", config, env)!;
      for (const changed of [
         { ...config, apiKey: "key-2" },
         { ...config, secretKey: "secret-2" },
         { ...config, baseUrl: "https://portal.packzy.com/api/v2" },
      ]) {
         const next = computeVerificationFingerprint("steadfast", "environment", changed, env);
         expect(next).not.toBe(fp);
         expect(isVerificationCurrent({ lastTestOk: true, lastTestFingerprint: fp }, next)).toBe(false);
      }
      // Source flip database<->environment invalidates.
      const dbFp = computeVerificationFingerprint("steadfast", "database", config, env);
      expect(isVerificationCurrent({ lastTestOk: true, lastTestFingerprint: fp }, dbFp)).toBe(false);
      // Store ID is a credential value and is bound in.
      const pathao = { clientId: "c", clientSecret: "s", username: "u", password: "p", storeId: "1", baseUrl: "https://api-hermes.pathao.com" };
      const p1 = computeVerificationFingerprint("pathao", "environment", pathao, env);
      const p2 = computeVerificationFingerprint("pathao", "environment", { ...pathao, storeId: "2" }, env);
      expect(p1).not.toBe(p2);
   });

   it("missing/invalid HMAC key fails closed, no fallback", () => {
      expect(verificationHmacKeyState({})).toBe("missing");
      expect(verificationHmacKeyState({ COURIER_VERIFICATION_HMAC_KEY: "not-base64!!" })).toBe("invalid");
      expect(verificationHmacKeyState({ COURIER_VERIFICATION_HMAC_KEY: randomBytes(16).toString("base64") })).toBe("invalid");
      expect(computeVerificationFingerprint("steadfast", "environment", config, {})).toBeNull();
      // Encryption key is never borrowed.
      expect(computeVerificationFingerprint("steadfast", "environment", config,
         { COURIER_ENCRYPTION_KEY: KEY })).toBeNull();
      const fp = computeVerificationFingerprint("steadfast", "environment", config, env);
      expect(isVerificationCurrent({ lastTestOk: true, lastTestFingerprint: fp }, null)).toBe(false);
   });

   it("legacy records without fingerprint require retest", () => {
      const fp = computeVerificationFingerprint("steadfast", "environment", config, env);
      expect(isVerificationCurrent({ lastTestOk: true, lastTestFingerprint: null }, fp)).toBe(false);
      expect(isVerificationCurrent({ lastTestOk: false, lastTestFingerprint: fp }, fp)).toBe(false);
      expect(isVerificationCurrent(null, fp)).toBe(false);
   });

   it("successful test stores fingerprint; failure clears it; never exposed", async () => {
      const writes: any[] = [];
      const db = { courierProvider: { updateMany: async (args: any) => { writes.push(args); return { count: 1 }; } } };
      await recordConnectionTestResult(db, "steadfast", true, "ok", "fp-value");
      expect(writes[0].data).toMatchObject({ lastTestOk: true, lastTestFingerprint: "fp-value" });
      await recordConnectionTestResult(db, "steadfast", false, "rejected", "fp-value");
      expect(writes[1].data).toMatchObject({ lastTestOk: false, lastTestFingerprint: null });
      const serialized = serializeProvider({
         id: "1", name: "Steadfast", lastTestOk: true, lastTestFingerprint: "fp-value",
      });
      expect(JSON.stringify(serialized)).not.toContain("fp-value");
      expect(serialized).not.toHaveProperty("lastTestFingerprint");
   });

   it("booking-gate state rejects stale fingerprint (env change)", async () => {
      const envCreds = {
         ...env,
         STEADFAST_API_KEY: "key-1", STEADFAST_SECRET_KEY: "secret-1",
      };
      const fp = computeVerificationFingerprint("steadfast", "environment", config, env);
      const mkDb = (fingerprint: string | null) => ({
         courierProvider: {
            findFirst: async () => ({ id: "p1", lastTestOk: true, lastTestFingerprint: fingerprint }),
         },
         courierCredential: { findUnique: async () => null },
      });
      await expect(getProviderVerificationState(mkDb(fp), "steadfast", envCreds))
         .resolves.toEqual({ active: true, verified: true });
      // Env credential changed after the test -> stale.
      await expect(getProviderVerificationState(mkDb(fp), "steadfast",
         { ...envCreds, STEADFAST_API_KEY: "key-2" }))
         .resolves.toEqual({ active: true, verified: false });
      // Legacy null fingerprint -> unverified.
      await expect(getProviderVerificationState(mkDb(null), "steadfast", envCreds))
         .resolves.toEqual({ active: true, verified: false });
      // Missing HMAC key -> fail closed.
      const { COURIER_VERIFICATION_HMAC_KEY: _omit, ...noKey } = envCreds;
      await expect(getProviderVerificationState(mkDb(fp), "steadfast", noKey))
         .resolves.toEqual({ active: true, verified: false });
   });
});

describe("courier notifications", () => {
   it("preferences default OFF for every courier event", () => {
      const prefs = resolveNotificationPrefs(undefined);
      for (const def of NOTIFICATION_EVENTS.filter((e) => e.key.startsWith("courier."))) {
         expect(prefs.events[def.key]).toMatchObject({ toast: false, sound: false, browser: false });
      }
      // Explicit opt-in is preserved.
      const opted = resolveNotificationPrefs({
         notificationPrefs: { events: { "courier.booked": { toast: true } } },
      });
      expect(opted.events["courier.booked"].toast).toBe(true);
   });

   it("producer writes one broadcast row, no customer data", async () => {
      const rows: any[] = [];
      const notify = createCourierNotifier({
         notification: { create: async ({ data }: any) => { rows.push(data); } },
      });
      await notify({ event: "courier.booked", providerLabel: "Steadfast", merchantRef: "ORD_12" });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ userId: null, category: "courier.booked" });
      expect(rows[0].message).toContain("ORD_12");
      // Bulk aggregation summary.
      await notify({ event: "courier.booking_failed", providerLabel: "Pathao", count: 3 });
      expect(rows[1].message).toContain("3 Pathao shipments");
   });

   it("only reliable transitions map to events", () => {
      expect(courierEventForShipmentState("Delivered", "In Courier")).toBe("courier.delivered");
      expect(courierEventForShipmentState("Returned", "In Courier")).toBe("courier.returned");
      expect(courierEventForShipmentState("Cancelled", "Pending")).toBe("courier.cancelled");
      expect(courierEventForShipmentState("Exception", "In Courier")).toBe("courier.exception");
      // Unsupported / noisy transitions stay silent.
      expect(courierEventForShipmentState("In Courier", "Pending")).toBeNull();
      expect(courierEventForShipmentState("Hold", "In Courier")).toBeNull();
      expect(courierEventForShipmentState("Delivered", "Delivered")).toBeNull();
      expect(courierEventForShipmentState(null, "Pending")).toBeNull();
   });

   it("status producer runs after persistence; replay does not re-notify", async () => {
      const notifications: any[] = [];
      const shipment: any = {
         id: "s1", orderId: "o1", provider: "steadfast",
         merchantRef: "ORD_1", bookingState: "BOOKED",
         shipmentState: "In Courier", consignmentId: "C1",
         trackingCode: null, providerStatus: "In Transit",
         deliveryCharge: null, bookedAt: new Date(), lastSyncAt: null,
      };
      const tx: any = {
         courierShipment: {
            updateMany: async () => ({ count: 1 }),
            findUnique: async () => ({ ...shipment, shipmentState: "Delivered" }),
         },
         courierShipmentEvent: {
            create: async () => ({}),
            findFirst: async () => null,
         },
         order: { update: async () => ({}) },
         auditLog: { create: async () => ({}) },
      };
      const db: any = { $transaction: async (cb: any) => cb(tx) };
      const actor: any = { id: "u1", label: "Admin" };
      const deps = {
         notify: async (input: any) => { notifications.push(input); },
      };
      await applyProviderStatus(db, shipment, "Delivered", actor, "SYNC", deps);
      expect(notifications).toEqual([
         expect.objectContaining({ event: "courier.delivered", merchantRef: "ORD_1" }),
      ]);
      // Replay on the terminal shipment: no applied transition,
      // no second notification.
      const terminal = { ...shipment, shipmentState: "Delivered" };
      tx.courierShipment.findUnique = async () => terminal;
      await applyProviderStatus(db, terminal, "Delivered", actor, "SYNC", deps);
      expect(notifications).toHaveLength(1);
   });
});
