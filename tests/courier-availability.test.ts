import { describe, it, expect } from "vitest";
import { getConfiguredApiProviders } from "@src/lib/courier/credentials";
import { encryptCourierPayload } from "@src/lib/courier/crypto";
import {
   COURIER_PROVIDER_CAPABILITIES,
   isProviderBookable,
   resolveBookingSwitches,
} from "@src/lib/courier/config";

// Phase B availability: tier 1 "configured" comes from the
// Phase 2 resolver (effectiveConfigured). Hermetic — in-memory
// fake Prisma + explicit env, same pattern as
// courier-credentials.test.ts.

const KEY_A = Buffer.alloc(32, 0x11).toString("base64");
const KEY_B = Buffer.alloc(32, 0x22).toString("base64");
const ENC_ENV = { COURIER_ENCRYPTION_KEY: KEY_A };

const PATHAO_VALUES = {
   PATHAO_CLIENT_ID: "cid-db",
   PATHAO_CLIENT_SECRET: "secret-db",
   PATHAO_USERNAME: "merchant@example.com",
   PATHAO_PASSWORD: "password-db",
   PATHAO_STORE_ID: "42",
};
const PATHAO_ENV = {
   PATHAO_CLIENT_ID: "cid-env",
   PATHAO_CLIENT_SECRET: "secret-env",
   PATHAO_USERNAME: "env@example.com",
   PATHAO_PASSWORD: "password-env",
   PATHAO_STORE_ID: "7",
};
const STEADFAST_ENV = {
   STEADFAST_API_KEY: "sf-key",
   STEADFAST_SECRET_KEY: "sf-secret",
};

function makeDb(rows: Record<string, any> = {}) {
   const map = new Map(Object.entries(rows));
   return {
      courierCredential: {
         findUnique: async ({ where }: any) => map.get(where.provider) ?? null,
      },
   } as any;
}

function storedRow(provider: string, values: Record<string, string>, env = ENC_ENV) {
   return {
      provider,
      payload: encryptCourierPayload(JSON.stringify(values), env),
      updatedById: "admin-1",
      updatedByLabel: "Admin One",
      createdAt: new Date(),
      updatedAt: new Date(),
   };
}

describe("configured API providers (Phase B availability)", () => {
   it("excludes providers with no credentials anywhere", async () => {
      const providers = await getConfiguredApiProviders(makeDb(), {
         ...ENC_ENV,
      });
      expect(providers).toEqual([]);
   });

   it("includes a complete database-stored set", async () => {
      const db = makeDb({ pathao: storedRow("pathao", PATHAO_VALUES) });
      const providers = await getConfiguredApiProviders(db, { ...ENC_ENV });
      expect(providers).toEqual([{ provider: "pathao", label: "Pathao" }]);
   });

   it("includes environment-configured providers when valid", async () => {
      const providers = await getConfiguredApiProviders(makeDb(), {
         ...ENC_ENV,
         ...STEADFAST_ENV,
         ...PATHAO_ENV,
      });
      expect(providers).toEqual([
         { provider: "steadfast", label: "Steadfast" },
         { provider: "pathao", label: "Pathao" },
      ]);
   });

   it("excludes an incomplete environment set", async () => {
      const { PATHAO_PASSWORD, ...partial } = PATHAO_ENV;
      const providers = await getConfiguredApiProviders(makeDb(), {
         ...ENC_ENV,
         ...partial,
      });
      expect(providers).toEqual([]);
   });

   it("excludes env config with an untrusted base URL", async () => {
      const providers = await getConfiguredApiProviders(makeDb(), {
         ...ENC_ENV,
         ...PATHAO_ENV,
         PATHAO_BASE_URL: "https://evil.example.com",
      });
      expect(providers).toEqual([]);
   });

   it("unreadable stored set with env fallback is configured via env", async () => {
      // Stored under a different key: undecryptable here.
      const db = makeDb({
         pathao: storedRow("pathao", PATHAO_VALUES, {
            COURIER_ENCRYPTION_KEY: KEY_B,
         }),
      });
      const providers = await getConfiguredApiProviders(db, {
         ...ENC_ENV,
         ...PATHAO_ENV,
      });
      expect(providers).toEqual([{ provider: "pathao", label: "Pathao" }]);
   });

   it("unreadable stored set without fallback is excluded", async () => {
      const db = makeDb({
         pathao: storedRow("pathao", PATHAO_VALUES, {
            COURIER_ENCRYPTION_KEY: KEY_B,
         }),
      });
      const providers = await getConfiguredApiProviders(db, { ...ENC_ENV });
      expect(providers).toEqual([]);
   });

   it("incomplete stored set with env fallback is configured via env", async () => {
      const { PATHAO_PASSWORD, ...partial } = PATHAO_VALUES;
      const db = makeDb({ pathao: storedRow("pathao", partial) });
      const providers = await getConfiguredApiProviders(db, {
         ...ENC_ENV,
         ...PATHAO_ENV,
      });
      expect(providers).toEqual([{ provider: "pathao", label: "Pathao" }]);
   });

   it("incomplete stored set without fallback is excluded", async () => {
      const { PATHAO_PASSWORD, ...partial } = PATHAO_VALUES;
      const db = makeDb({ pathao: storedRow("pathao", partial) });
      const providers = await getConfiguredApiProviders(db, { ...ENC_ENV });
      expect(providers).toEqual([]);
   });

   it("returns ids and labels only — no source or health detail", async () => {
      const db = makeDb({ pathao: storedRow("pathao", PATHAO_VALUES) });
      const providers = await getConfiguredApiProviders(db, { ...ENC_ENV });
      for (const entry of providers) {
         expect(Object.keys(entry).sort()).toEqual(["label", "provider"]);
      }
   });
});

describe("provider capabilities and bookable tier (Phase B/C1)", () => {
   it("keeps configured, verified and bookable separate", () => {
      expect(COURIER_PROVIDER_CAPABILITIES.pathao.testSupported).toBe(true);
      expect(COURIER_PROVIDER_CAPABILITIES.steadfast.testSupported).toBe(true);
      // Phase C1 implemented the Pathao booking client.
      expect(COURIER_PROVIDER_CAPABILITIES.pathao.bookingImplemented).toBe(true);
   });

   it("live booking stays disabled until admin switches enable it", () => {
      const off = resolveBookingSwitches(null);
      expect(off.globalEnabled).toBe(false);
      expect(isProviderBookable("steadfast", true, off)).toBe(false);
      expect(isProviderBookable("pathao", true, off)).toBe(false);
      const globalOnly = resolveBookingSwitches({
         courierLiveBookingEnabled: true,
      });
      expect(isProviderBookable("steadfast", true, globalOnly)).toBe(false);
      const both = resolveBookingSwitches({
         courierLiveBookingEnabled: true,
         courierBookingEnabledSteadfast: true,
      });
      expect(isProviderBookable("steadfast", true, both, true)).toBe(true);
      expect(isProviderBookable("pathao", true, both)).toBe(false);
      expect(isProviderBookable("steadfast", false, both)).toBe(false);
      // Non-boolean values never enable booking.
      const junk = resolveBookingSwitches({
         courierLiveBookingEnabled: "yes",
         courierBookingEnabledSteadfast: 1,
      });
      expect(isProviderBookable("steadfast", true, junk)).toBe(false);
   });
});
