import { describe, it, expect, vi } from "vitest";
vi.mock("@src/lib/prisma", () => ({ prisma: {} }));
import { lookupCourierAreas, parseAreaLookupParams } from "@src/lib/courier/areaLookup";
import { courierEnvironmentForBaseUrl } from "@src/lib/courier/baseUrl";
import { capProviderField, providerMessage } from "@src/lib/courier/http";
import { recordWebhookOutcome, resetWebhookAuditSampling, shouldRecordWebhookOutcome } from "@src/lib/courier/webhook";
import { createCourierNotifier } from "@src/lib/courier/courierNotifications";
import { deriveLastCronRun } from "@src/lib/courier/syncHealth";
import { importRedxPickupStores, mapRedxStoreToPickup } from "@src/lib/courier/pickupLocations";
import { createTaratariProvider } from "@src/lib/courier/taratari";
import { saveProviderCredentials, resolveProviderHealth } from "@src/lib/courier/credentials";

const ENC = { COURIER_ENCRYPTION_KEY: Buffer.alloc(32, 0x33).toString("base64") };
const actor = { id: "a1", label: "Admin" };

describe("Pathao area lookup service", () => {
   it("validates hierarchy parents before any provider call", () => {
      expect(() => parseAreaLookupParams({ provider: "pathao", level: "zone" })).toThrow(/parent city/);
      expect(parseAreaLookupParams({ provider: "pathao", level: "zone", parentId: "1" }).parentId).toBe("1");
      expect(() => parseAreaLookupParams({ provider: "nope", level: "city" })).toThrow(/Unknown/);
   });
   it("capability/active/configured gating, capped locations, no fake data", async () => {
      const client = { lookupAreas: vi.fn(async () => ({ level: "city", locations: [{ id: 1, name: "Dhaka" }, { id: 2, name: "x".repeat(300) }] })) };
      const deps: any = { providerFactory: async () => client, configuredProviders: ["pathao"], activeProviders: ["pathao"] };
      const r = await lookupCourierAreas({ provider: "pathao", level: "city" }, deps);
      expect(r.locations[0]).toEqual({ id: 1, name: "Dhaka" });
      expect(r.locations[1].name).toHaveLength(120);
      await expect(lookupCourierAreas({ provider: "steadfast", level: "city" }, deps))
         .rejects.toMatchObject({ code: "COURIER_AREA_UNSUPPORTED" });
      await expect(lookupCourierAreas({ provider: "pathao", level: "city" }, { ...deps, activeProviders: [] }))
         .rejects.toMatchObject({ code: "COURIER_PROVIDER_NOT_ACTIVE" });
      await expect(lookupCourierAreas({ provider: "pathao", level: "city" }, { ...deps, configuredProviders: [] }))
         .rejects.toMatchObject({ code: "COURIER_NOT_CONFIGURED" });
      expect(client.lookupAreas).toHaveBeenCalledTimes(1);
   });
});

describe("environment classification + field caps + redaction", () => {
   it("sandbox/live/unknown from host only", () => {
      expect(courierEnvironmentForBaseUrl("https://courier-api-sandbox.pathao.com")).toBe("sandbox");
      expect(courierEnvironmentForBaseUrl("https://api-hermes.pathao.com")).toBe("live");
      expect(courierEnvironmentForBaseUrl("https://staging.ecourier.com.bd/api")).toBe("sandbox");
      expect(courierEnvironmentForBaseUrl("https://evil.example.com")).toBe("unknown");
      expect(courierEnvironmentForBaseUrl("")).toBe("unknown");
      expect(courierEnvironmentForBaseUrl(null)).toBe("unknown");
   });
   it("caps untrusted fields", () => {
      expect(capProviderField("  a\u0001b  " + "x".repeat(200), 100)).toHaveLength(100);
      expect(capProviderField("", 100)).toBeNull();
      expect(capProviderField(123, 100)).toBe("123");
   });
   it("redacts short unlabeled secret-shaped tokens, keeps plain words", () => {
      const msg = providerMessage({ message: "rejected key Ab3dEf7h-9x for parcel pending status" });
      expect(msg).not.toContain("Ab3dEf7h-9x");
      expect(msg).toContain("pending");
      expect(providerMessage({ message: "order in_transit delivered" })).toContain("in_transit");
   });
});

function credDb() {
   const rows = new Map<string, any>(); const audits: any[] = [];
   const db: any = { rows, audits,
      courierProvider: { updateMany: async () => ({ count: 0 }) },
      courierCredential: {
         findUnique: async ({ where }: any) => rows.get(where.provider) ?? null,
         create: async ({ data }: any) => {
            if (rows.has(data.provider)) { const e: any = new Error("unique"); e.code = "P2002"; throw e; }
            const row = { ...data, updatedAt: new Date() }; rows.set(data.provider, row); return row;
         },
         updateMany: async ({ where, data }: any) => {
            const row = rows.get(where.provider);
            if (!row || row.payload !== where.payload) return { count: 0 };
            Object.assign(row, data, { updatedAt: new Date() }); return { count: 1 };
         },
      },
      auditLog: { create: async ({ data }: any) => { audits.push(data); return data; } },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}
const SF = { STEADFAST_API_KEY: "api-key-1234", STEADFAST_SECRET_KEY: "secret-key-1234" };

describe("credential CAS / min-length / env-seed disclosure", () => {
   it("concurrent change between read and write => 409, other save preserved", async () => {
      const db = credDb();
      await saveProviderCredentials(db, "steadfast", { values: SF }, actor, undefined, ENC, async () => {});
      // Simulate concurrent save by mutating payload during verify.
      const result = await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-key-9999" } }, actor, undefined, ENC,
         async () => { db.rows.get("steadfast").payload = "concurrent-payload"; });
      expect(result.ok).toBe(false);
      if (!result.ok) { expect(result.status).toBe(409); expect(result.code).toBe("CREDENTIAL_CONFLICT"); }
      expect(db.rows.get("steadfast").payload).toBe("concurrent-payload");
   });
   it("short newly-submitted secret rejected; short identifier exempt", async () => {
      const db = credDb();
      const bad = await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "short", STEADFAST_SECRET_KEY: "secret-key-1234" } },
         actor, undefined, ENC, async () => {});
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.code).toBe("SECRET_TOO_SHORT");
      expect(db.rows.size).toBe(0);
   });
   it("env seeding disclosed in health + result + audit", async () => {
      const db = credDb();
      const env = { ...ENC, STEADFAST_API_KEY: "env-api-1234", STEADFAST_SECRET_KEY: "env-secret-1234" };
      const health = await resolveProviderHealth("steadfast", db, env);
      expect(health.envSeedOnFirstSave).toBe(true);
      expect(health.environment).toBe("live");
      const result = await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "new-api-1234" } }, actor, undefined, env, async () => {});
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.seededFromEnvironment).toBe(true);
      expect(db.audits.at(-1).changes.seededFromEnvironment).toBe(true);
   });
});

describe("webhook audit sampling + notification cooldown + last cron", () => {
   it("samples identical rejected outcomes per window", async () => {
      resetWebhookAuditSampling();
      expect(shouldRecordWebhookOutcome("k", 0).record).toBe(true);
      expect(shouldRecordWebhookOutcome("k", 1000).record).toBe(false);
      expect(shouldRecordWebhookOutcome("k", 2000).suppressed).toBe(2);
      const next = shouldRecordWebhookOutcome("k", 61_000);
      expect(next).toEqual({ record: true, suppressed: 2 });
      resetWebhookAuditSampling();
      const creates: any[] = [];
      const db = { auditLog: { create: async ({ data }: any) => { creates.push(data); } } };
      await recordWebhookOutcome(db, "steadfast", "rejected_auth");
      await recordWebhookOutcome(db, "steadfast", "rejected_auth");
      expect(creates).toHaveLength(1);
   });
   it("exception re-notify suppressed within cooldown", async () => {
      const created: any[] = [];
      const db = { notification: {
         findFirst: async () => (created.length ? { id: "n1" } : null),
         create: async ({ data }: any) => { created.push(data); },
      } };
      const notify = createCourierNotifier(db);
      await notify({ event: "courier.exception", providerLabel: "Pathao", merchantRef: "M1" });
      await notify({ event: "courier.exception", providerLabel: "Pathao", merchantRef: "M1" });
      expect(created).toHaveLength(1);
      await notify({ event: "courier.delivered", providerLabel: "Pathao", merchantRef: "M1" });
      expect(created).toHaveLength(2); // non-cooldown events unaffected
   });
   it("last cron honest states", () => {
      expect(deriveLastCronRun([]).lastRunAt).toBeNull();
      expect(deriveLastCronRun([]).label).toMatch(/No reconcile run recorded/);
      const cron = deriveLastCronRun([{ createdAt: "2026-12-11T00:00:00Z", changes: { operation: "reconcile_run", source: "cron" } }]);
      expect(cron.source).toBe("cron");
      const admin = deriveLastCronRun([{ createdAt: "2026-12-11T00:00:00Z", changes: { operation: "reconcile_run", source: "admin" } }]);
      expect(admin.label).toMatch(/cron not proven/);
   });
});

describe("REDX pickup-store import + Taratari exchange flag", () => {
   it("mapping + confirm required + skip existing, no auto-create", async () => {
      expect(mapRedxStoreToPickup({ id: 7, name: "Main", areaId: 3 }).redxPickupStoreId).toBe(7);
      const rows: any[] = [{ id: "p1", name: "Old", redxPickupStoreId: 7, isDeleted: false }];
      const db: any = {
         courierPickupLocation: {
            findFirst: async ({ where }: any) => rows.find((r) =>
               (where.redxPickupStoreId !== undefined && r.redxPickupStoreId === where.redxPickupStoreId && !r.isDeleted) ||
               (where.name !== undefined && r.name === where.name && !r.isDeleted)) ?? null,
            create: async ({ data }: any) => { const r = { id: `p${rows.length + 1}`, isDeleted: false, ...data }; rows.push(r); return r; },
            updateMany: async () => ({ count: 0 }),
         },
         warehouse: { findFirst: async () => null },
         auditLog: { create: async ({ data }: any) => data },
         $transaction: async (fn: any) => fn(db),
      };
      const stores = [{ id: 7, name: "Main" }, { id: 8, name: "Branch", areaId: 5 }];
      await expect(importRedxPickupStores({ stores, selectedStoreIds: [8], confirm: false }, actor, db))
         .rejects.toMatchObject({ code: "COURIER_PICKUP_IMPORT_CONFIRM_REQUIRED" });
      expect(rows).toHaveLength(1);
      const r = await importRedxPickupStores({ stores, selectedStoreIds: [7, 8, 99], confirm: true }, actor, db);
      expect(r.created).toHaveLength(1);
      expect(r.created[0].redxPickupStoreId).toBe(8);
      expect(r.skipped.map((s) => s.storeId)).toEqual([7, 99]);
   });
   it("taratari sends exchange:true only for exchange bookings", async () => {
      const bodies: any[] = [];
      const fetchImpl: any = async (_url: string, init: any) => {
         bodies.push(JSON.parse(init.body));
         return { status: 200, ok: true, text: async () => JSON.stringify({ status: true, results: [{ status: true, tracking_id: "T1" }] }) };
      };
      const client = createTaratariProvider(
         { apiKey: "k12345678", secretKey: "s12345678", baseUrl: "https://taratariexpress.com.bd/api/v1" } as any,
         fetchImpl,
      );
      const base = { invoice: "M1", recipientName: "C", recipientPhone: "01711111111", recipientAddress: "Dhaka", codAmount: 100, recipientArea: "Mirpur" };
      await client.createConsignment(base);
      await client.createConsignment({ ...base, exchange: true });
      expect(bodies[0].parcels[0].exchange).toBeUndefined();
      expect(bodies[1].parcels[0].exchange).toBe(true);
   });
});
