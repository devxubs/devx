import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
   evaluateLiveBookingEligibility,
   isProviderBookable,
   resolveBookingSwitches,
} from "@src/lib/courier/config";
import { bookShipment } from "@src/lib/courier/booking";
import { computeVerificationFingerprint } from "@src/lib/courier/verification";
import { randomBytes } from "crypto";

// Batch 2: verified means fingerprint-current. Test env carries
// its own HMAC key + env credentials; the fake row stores the
// matching fingerprint.
process.env.COURIER_VERIFICATION_HMAC_KEY = randomBytes(32).toString("base64");
process.env.STEADFAST_API_KEY = "test-key";
process.env.STEADFAST_SECRET_KEY = "test-secret";
const TEST_FINGERPRINT = computeVerificationFingerprint(
   "steadfast", "environment",
   { apiKey: "test-key", secretKey: "test-secret", baseUrl: "https://portal.packzy.com/api/v1" },
);

// Batch D Rule 9.3: live booking enable requires configured +
// active + currently connection-verified, enforced server-side
// at settings save and again at the booking gate.

const switchesOn = {
   globalEnabled: true,
   providerEnabled: {
      steadfast: true, pathao: true, redx: true,
      ecourier: true, taratari: true,
   },
};

describe("Rule 9.3 eligibility", () => {
   it("1. unconfigured cannot enable", () => {
      const r = evaluateLiveBookingEligibility({
         configured: false, active: true, verified: true,
      });
      expect(r.eligible).toBe(false);
      expect(r.missing.join(" ")).toMatch(/not configured/);
   });
   it("2. inactive cannot enable", () => {
      const r = evaluateLiveBookingEligibility({
         configured: true, active: false, verified: true,
      });
      expect(r.eligible).toBe(false);
      expect(r.missing.join(" ")).toMatch(/not active/);
   });
   it("3. unverified cannot enable", () => {
      const r = evaluateLiveBookingEligibility({
         configured: true, active: true, verified: false,
      });
      expect(r.eligible).toBe(false);
      expect(r.missing.join(" ")).toMatch(/not verified/);
   });
   it("4. stale verification (cleared lastTestOk) cannot enable", () => {
      // Batch C clears lastTestOk to null on credential change;
      // verified is derived as lastTestOk === true, so stale = false.
      const staleVerified = (null as boolean | null) === true;
      expect(evaluateLiveBookingEligibility({
         configured: true, active: true, verified: staleVerified,
      }).eligible).toBe(false);
      expect(isProviderBookable("steadfast", true, switchesOn, staleVerified))
         .toBe(false);
   });
   it("5. configured + active + verified can be explicitly enabled", () => {
      expect(evaluateLiveBookingEligibility({
         configured: true, active: true, verified: true,
      })).toEqual({ eligible: true, missing: [] });
      expect(isProviderBookable("steadfast", true, switchesOn, true)).toBe(true);
   });
   it("6. existing OFF settings remain OFF", () => {
      const off = resolveBookingSwitches({});
      expect(off.globalEnabled).toBe(false);
      expect(Object.values(off.providerEnabled)).toEqual(
         [false, false, false, false, false],
      );
      expect(isProviderBookable("steadfast", true, off, true)).toBe(false);
      // Verified defaults fail-closed when omitted.
      expect(isProviderBookable("steadfast", true, switchesOn)).toBe(false);
   });
});

describe("Rule 9.3 booking gate", () => {
   function dbWith(lastTestOk: boolean | null) {
      return {
         courierShipment: { findUnique: async () => null },
         storeSetting: { findUnique: async () => ({ customConfig: {} }) },
         courierCredential: { findUnique: async () => null },
         courierProvider: {
            findFirst: async () => ({
               id: "prov-1", adapterId: "steadfast",
               integrationType: "API", isActive: true,
               deliveryConfig: null, lastTestOk,
               lastTestFingerprint: lastTestOk ? TEST_FINGERPRINT : null,
            }),
         },
      } as any;
   }
   const input = {
      orderId: "o1", provider: "steadfast", idempotencyKey: "k1",
      actor: { id: "u", label: "A" }, actorIsAdmin: true,
   } as any;

   it("unverified/stale provider is rejected before any provider call", async () => {
      for (const lastTestOk of [null, false]) {
         const factory = vi.fn(async () => { throw new Error("must not be called"); });
         await expect(bookShipment(input, {
            db: dbWith(lastTestOk), switches: switchesOn,
            configuredProviders: ["steadfast"] as any,
            providerFactory: factory,
         })).rejects.toMatchObject({ code: "COURIER_NOT_VERIFIED" });
         expect(factory).not.toHaveBeenCalled();
      }
   });

   it("9. verified provider passes the gate (no booking executed here)", async () => {
      const factory = vi.fn(async () => { throw new Error("must not be called"); });
      // Order lookup fails after the gate, so no provider call and
      // no shipment is created by merely passing eligibility.
      const db = dbWith(true);
      db.order = { findUnique: async () => null };
      await expect(bookShipment(input, {
         db, switches: switchesOn,
         configuredProviders: ["steadfast"] as any,
         providerFactory: factory,
      })).rejects.not.toMatchObject({ code: "COURIER_NOT_VERIFIED" });
      expect(factory).not.toHaveBeenCalled();
   });
});

// --- Settings save enforcement (bypassing the UI) ---
const requirePermission = vi.fn();
const getAllProviderHealth = vi.fn();
const settingFindUnique = vi.fn();
const providerFindFirst = vi.fn();
const txUpsert = vi.fn();

vi.mock("@src/lib/auth", () => ({
   requireActiveSession: vi.fn(),
   requirePermission: (...args: any[]) => requirePermission(...args),
}));
vi.mock("@src/lib/orderStatusServer", () => ({
   loadEffectiveStatusDefs: async () => [],
}));
vi.mock("@src/lib/courier/credentials", () => ({
   getAllProviderHealth: (...args: any[]) => getAllProviderHealth(...args),
   resolveVerificationFingerprint: async () => ({
      configured: true, source: "environment",
      fingerprint: TEST_FINGERPRINT,
   }),
}));
vi.mock("@src/lib/prisma", () => ({
   prisma: {
      storeSetting: { findUnique: (...a: any[]) => settingFindUnique(...a) },
      courierProvider: { findFirst: (...a: any[]) => providerFindFirst(...a) },
      warehouse: { findFirst: async () => null },
      $transaction: async (fn: any) => fn({
         storeSetting: {
            findUnique: async () => ({ id: "default", customConfig: {} }),
            upsert: (...a: any[]) => txUpsert(...a),
         },
      }),
   },
}));

import { PUT } from "@src/app/api/settings/route";

function putRequest(customConfig: Record<string, unknown>) {
   return new NextRequest("http://localhost/api/settings", {
      method: "PUT",
      body: JSON.stringify({ customConfig }),
      headers: { "content-type": "application/json" },
   });
}

beforeEach(() => {
   vi.clearAllMocks();
   requirePermission.mockResolvedValue({
      isAdmin: true, session: { id: "admin-1" },
      hasPermission: () => true,
   });
   settingFindUnique.mockResolvedValue({ customConfig: {} });
   txUpsert.mockResolvedValue({ id: "default", customConfig: {} });
});

describe("Rule 9.3 settings save (UI bypass)", () => {
   it("7. server rejects enabling an unverified provider", async () => {
      getAllProviderHealth.mockResolvedValue([
         { provider: "steadfast", effectiveConfigured: true },
      ]);
      providerFindFirst.mockResolvedValue({
         id: "p1", lastTestOk: null,
      });
      const res = await PUT(putRequest({
         courierLiveBookingEnabled: true,
         courierBookingEnabledSteadfast: true,
      }));
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.message).toMatch(/not verified/);
      expect(txUpsert).not.toHaveBeenCalled();
   });

   it("7b. server rejects enabling an unconfigured provider", async () => {
      getAllProviderHealth.mockResolvedValue([
         { provider: "pathao", effectiveConfigured: false },
      ]);
      providerFindFirst.mockResolvedValue({ id: "p2", lastTestOk: true });
      const res = await PUT(putRequest({
         courierBookingEnabledPathao: true,
      }));
      expect(res.status).toBe(400);
      expect((await res.json()).message).toMatch(/not configured/);
      expect(txUpsert).not.toHaveBeenCalled();
   });

   it("8. eligible explicit enable saves via main Settings workflow", async () => {
      getAllProviderHealth.mockResolvedValue([
         { provider: "steadfast", effectiveConfigured: true },
      ]);
      providerFindFirst.mockResolvedValue({ id: "p1", lastTestOk: true, lastTestFingerprint: TEST_FINGERPRINT });
      const res = await PUT(putRequest({
         courierLiveBookingEnabled: true,
         courierBookingEnabledSteadfast: true,
      }));
      expect(res.status).toBe(200);
      expect(txUpsert).toHaveBeenCalledTimes(1);
   });

   it("8b. ordinary save without enabling still works", async () => {
      const res = await PUT(putRequest({ defaultCourierNote: "Call first" }));
      expect(res.status).toBe(200);
      expect(getAllProviderHealth).not.toHaveBeenCalled();
   });
});
