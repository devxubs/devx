import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// Phase B: GET /api/courier/options — minimal payload, admin or
// order_update access, no sensitive fields. Auth, the resolver
// and Prisma are mocked; the route logic itself is real.

const requireAdmin = vi.fn();
const requirePermission = vi.fn();
const getConfiguredApiProviders = vi.fn();
const findUnique = vi.fn();
const providerFindMany = vi.fn();

vi.mock("@src/lib/auth", () => ({
   requireAdmin: (...args: any[]) => requireAdmin(...args),
   requirePermission: (...args: any[]) => requirePermission(...args),
}));
vi.mock("@src/lib/courier/credentials", () => ({
   getConfiguredApiProviders: (...args: any[]) =>
      getConfiguredApiProviders(...args),
   resolveVerificationFingerprint: async () => ({
      configured: true, source: "environment", fingerprint: "test-fingerprint",
   }),
}));
vi.mock("@src/lib/prisma", () => ({
   prisma: {
      storeSetting: { findUnique: (...args: any[]) => findUnique(...args) },
      courierProvider: { findMany: (...args: any[]) => providerFindMany(...args) },
   },
}));

import { GET } from "@src/app/api/courier/options/route";

const request = () =>
   new NextRequest("http://localhost/api/courier/options", { method: "GET" });
const denied = (status: number) =>
   NextResponse.json({ error: "denied" }, { status });
const allowed = { session: { id: "user-1" } };

beforeEach(() => {
   vi.clearAllMocks();
   getConfiguredApiProviders.mockResolvedValue([
      { provider: "pathao", label: "Pathao" },
   ]);
   // Active API row for pathao; no manual rows.
   providerFindMany.mockImplementation(async ({ where }: any) =>
      where?.integrationType === "API"
         ? [{ adapterId: "pathao", lastTestOk: true, lastTestFingerprint: "test-fingerprint" }]
         : []);
   findUnique.mockResolvedValue({
      customConfig: {
         defaultCourierName: "Pathao",
         defaultCourierStatus: "In Courier",
      },
   });
});

describe("GET /api/courier/options permissions", () => {
   it("allows administrators", async () => {
      requireAdmin.mockResolvedValue(allowed);
      const res = await GET(request());
      expect(res.status).toBe(200);
      expect(requirePermission).not.toHaveBeenCalled();
   });

   it("allows order_update staff", async () => {
      requireAdmin.mockResolvedValue(denied(403));
      requirePermission.mockResolvedValue(allowed);
      const res = await GET(request());
      expect(res.status).toBe(200);
      expect(requirePermission).toHaveBeenCalledWith(
         expect.anything(),
         expect.arrayContaining(["order_update"]),
      );
   });

   it("denies users with neither admin nor order_update", async () => {
      requireAdmin.mockResolvedValue(denied(403));
      requirePermission.mockResolvedValue(denied(403));
      const res = await GET(request());
      expect(res.status).toBe(403);
      expect(getConfiguredApiProviders).not.toHaveBeenCalled();
   });

   it("denies unauthenticated requests", async () => {
      requireAdmin.mockResolvedValue(denied(401));
      requirePermission.mockResolvedValue(denied(401));
      const res = await GET(request());
      expect(res.status).toBe(401);
   });
});

describe("GET /api/courier/options payload", () => {
   beforeEach(() => {
      requireAdmin.mockResolvedValue(allowed);
   });

   it("returns only selection data, booking disabled", async () => {
      const res = await GET(request());
      const body = await res.json();
      expect(body).toEqual({
         apiProviders: [{ provider: "pathao", label: "Pathao" }],
         manualCouriers: [
            "Manual/Direct",
            "Home Delivery",
            "Store Pickup",
            "In-House Delivery",
         ],
         defaultCourierName: "Pathao",
         defaultCourierStatus: "In Courier",
         liveBookingEnabled: false,
         moduleEnabled: true,
         defaultCourierNote: null,
         defaultCodChargePercent: null,
         defaultParcelWeightKg: null,
         // Phase C1: configured but switches off -> not bookable.
         bookableProviders: [],
      });
   });

   it("contains no sensitive fields anywhere in the payload", async () => {
      const res = await GET(request());
      const text = JSON.stringify(await res.json());
      for (const forbidden of [
         "PATHAO_",
         "STEADFAST_",
         "missing",
         "source",
         "stored",
         "health",
         "encryption",
         "ciphertext",
         "token",
         "secret",
         "password",
      ]) {
         expect(text.toLowerCase()).not.toContain(forbidden.toLowerCase());
      }
   });

   it("resolver failure degrades to manual-only, never errors", async () => {
      getConfiguredApiProviders.mockRejectedValue(new Error("db down"));
      const res = await GET(request());
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.apiProviders).toEqual([]);
      expect(body.manualCouriers.length).toBe(4);
      expect(body.liveBookingEnabled).toBe(false);
   });

   it("settings failure yields null defaults, still 200", async () => {
      findUnique.mockRejectedValue(new Error("db down"));
      const res = await GET(request());
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.defaultCourierName).toBeNull();
      expect(body.defaultCourierStatus).toBeNull();
      expect(body.apiProviders).toEqual([
         { provider: "pathao", label: "Pathao" },
      ]);
   });

   it("env-only configured provider (no active API row) is not offered", async () => {
      providerFindMany.mockImplementation(async ({ where }: any) =>
         where?.integrationType === "API" ? [] : []);
      findUnique.mockResolvedValue({
         customConfig: {
            courierLiveBookingEnabled: true,
            courierBookingEnabledPathao: true,
         },
      });
      const res = await GET(request());
      const body = await res.json();
      expect(body.apiProviders).toEqual([]);
      expect(body.bookableProviders).toEqual([]);
   });

   it("active API row + switches on is bookable", async () => {
      findUnique.mockResolvedValue({
         customConfig: {
            courierLiveBookingEnabled: true,
            courierBookingEnabledPathao: true,
         },
      });
      const res = await GET(request());
      const body = await res.json();
      expect(body.bookableProviders).toEqual(["pathao"]);
   });
});
