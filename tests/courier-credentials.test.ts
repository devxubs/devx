import { describe, it, expect, vi } from "vitest";
import {
   getStoredCredentialValues,
   maskCredentialHint,
   maybeReencryptStored,
   resolveProviderConfig,
   resolveProviderHealth,
   saveProviderCredentials as saveWithValidation,
} from "@src/lib/courier/credentials";

// Existing Phase 2 tests exercise storage semantics; credential
// validation is stubbed to pass here and tested separately below.
const saveProviderCredentials: typeof saveWithValidation = (
   db,
   provider,
   input,
   actor,
   auditCtx,
   env,
) => saveWithValidation(db, provider, input, actor, auditCtx, env, async () => {});
import { encryptCourierPayload } from "@src/lib/courier/crypto";
import { recordConnectionTestResult } from "@src/lib/courier/providers";
import type { PathaoConfig } from "@src/lib/courier/config";

// Courier Phase 2: credential resolution, saving, rotation.
// Hermetic — an in-memory fake stands in for Prisma (the shape
// credentials.ts consumes: courierCredential findUnique / upsert
// / updateMany, auditLog.create, $transaction).

const KEY_A = Buffer.alloc(32, 0x11).toString("base64");
const KEY_B = Buffer.alloc(32, 0x22).toString("base64");
const ENC_ENV = { COURIER_ENCRYPTION_KEY: KEY_A };

const PATHAO_VALUES = {
   PATHAO_CLIENT_ID: "cid-db",
   PATHAO_CLIENT_SECRET: "csecret-db",
   PATHAO_USERNAME: "merchant@example.com",
   PATHAO_PASSWORD: "p@ss-db",
   PATHAO_STORE_ID: "42",
};
const PATHAO_ENV = {
   PATHAO_CLIENT_ID: "cid-env",
   PATHAO_CLIENT_SECRET: "csecret-env",
   PATHAO_USERNAME: "env@example.com",
   PATHAO_PASSWORD: "p@ss-env",
   PATHAO_STORE_ID: "7",
};
const ACTOR = { id: "admin-1", label: "Admin One" };

function makeDb() {
   const rows = new Map<string, any>();
   const audits: any[] = [];
   const providerRows = new Map<string, any>();
   const db: any = {
      rows,
      audits,
      providerRows,
      courierProvider: {
         updateMany: async ({ where, data }: any) => {
            const row = providerRows.get(where.adapterId);
            if (!row) return { count: 0 };
            Object.assign(row, data);
            return { count: 1 };
         },
      },
      courierCredential: {
         findUnique: async ({ where }: any) => rows.get(where.provider) ?? null,
         upsert: async ({ where, create, update }: any) => {
            const existing = rows.get(where.provider);
            const row = existing
               ? { ...existing, ...update }
               : { ...create, createdAt: new Date() };
            row.updatedAt = new Date();
            rows.set(where.provider, row);
            return row;
         },
         updateMany: async ({ where, data }: any) => {
            const row = rows.get(where.provider);
            if (row && row.payload === where.payload) {
               row.payload = data.payload;
               return { count: 1 };
            }
            return { count: 0 };
         },
      },
      auditLog: {
         create: async ({ data }: any) => {
            audits.push(data);
            return data;
         },
      },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}

function seedRow(db: any, provider: string, plaintext: unknown, env: any = ENC_ENV) {
   const payload = encryptCourierPayload(
      typeof plaintext === "string" ? plaintext : JSON.stringify(plaintext),
      env,
   );
   db.rows.set(provider, {
      provider,
      payload,
      updatedById: "admin-1",
      updatedByLabel: "Admin One",
      createdAt: new Date(),
      updatedAt: new Date(),
   });
   return payload;
}

describe("saving credentials (PUT semantics)", () => {
   it("stores an encrypted payload — never the plaintext secrets", async () => {
      const db = makeDb();
      const result = await saveProviderCredentials(
         db, "pathao", { values: { ...PATHAO_VALUES } }, ACTOR, undefined, ENC_ENV,
      );
      expect(result.ok).toBe(true);
      const row = db.rows.get("pathao");
      expect(row).toBeTruthy();
      for (const secret of Object.values(PATHAO_VALUES).filter((v) => v.length > 4)) { // short ids like store "42" can occur by chance in hashes/dates
         expect(row.payload).not.toContain(secret);
      }
      if (result.ok) {
         expect(result.operation).toBe("credentials_created");
         expect(result.health.effectiveSource).toBe("database");
         expect(result.health.stored.health).toBe("ok");
      }
   });

   it("rejects an incomplete first save with the missing key NAMES", async () => {
      const db = makeDb();
      const result = await saveProviderCredentials(
         db, "pathao",
         { values: { PATHAO_CLIENT_ID: "x" } },
         ACTOR, undefined, ENC_ENV,
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
         expect(result.status).toBe(400);
         expect(result.missing).toEqual(
            expect.arrayContaining([
               "PATHAO_CLIENT_SECRET", "PATHAO_USERNAME", "PATHAO_PASSWORD", "PATHAO_STORE_ID",
            ]),
         );
      }
      expect(db.rows.size).toBe(0);
   });

   it("partial update: blank fields preserve the stored values", async () => {
      const db = makeDb();
      await saveProviderCredentials(db, "pathao", { values: { ...PATHAO_VALUES } }, ACTOR, undefined, ENC_ENV);
      const result = await saveProviderCredentials(
         db, "pathao",
         { values: { PATHAO_PASSWORD: "new-pass", PATHAO_CLIENT_ID: "" } },
         ACTOR, undefined, ENC_ENV,
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
         expect(result.operation).toBe("credentials_updated");
         expect(result.updatedKeys).toEqual(["PATHAO_PASSWORD"]);
      }
      const resolved = await resolveProviderConfig("pathao", db, ENC_ENV);
      const config = resolved.config as PathaoConfig;
      expect(config.password).toBe("new-pass");
      expect(config.clientId).toBe("cid-db"); // preserved
      expect(config.clientSecret).toBe("csecret-db"); // preserved
   });

   it("first save seeds from a complete env set without re-typing", async () => {
      const db = makeDb();
      const env = { ...ENC_ENV, ...PATHAO_ENV };
      const result = await saveProviderCredentials(
         db, "pathao", { values: { PATHAO_PASSWORD: "override" } }, ACTOR, undefined, env,
      );
      expect(result.ok).toBe(true);
      const resolved = await resolveProviderConfig("pathao", db, env);
      const config = resolved.config as PathaoConfig;
      expect(config.password).toBe("override");
      expect(config.clientId).toBe("cid-env"); // seeded from env
   });

   it("rejects unknown keys, overlong values and untrusted base URLs", async () => {
      const db = makeDb();
      const unknown = await saveProviderCredentials(
         db, "pathao", { values: { ...PATHAO_VALUES, PATHAO_HACK: "x" } }, ACTOR, undefined, ENC_ENV,
      );
      expect(unknown.ok).toBe(false);
      if (!unknown.ok) expect(unknown.status).toBe(400);

      const overlong = await saveProviderCredentials(
         db, "pathao", { values: { ...PATHAO_VALUES, PATHAO_PASSWORD: "x".repeat(2049) } }, ACTOR, undefined, ENC_ENV,
      );
      expect(overlong.ok).toBe(false);

      const badUrl = await saveProviderCredentials(
         db, "pathao", { values: { ...PATHAO_VALUES }, baseUrl: "https://evil.example.com" }, ACTOR, undefined, ENC_ENV,
      );
      expect(badUrl.ok).toBe(false);
      if (!badUrl.ok) {
         expect(badUrl.status).toBe(400);
         expect(badUrl.code).toBe("UNTRUSTED_BASE_URL");
      }
      expect(db.rows.size).toBe(0);
   });

   it("accepts the Pathao sandbox base URL and stores it as the payload BASE_URL", async () => {
      const db = makeDb();
      const result = await saveProviderCredentials(
         db, "pathao",
         { values: { ...PATHAO_VALUES }, baseUrl: "https://courier-api-sandbox.pathao.com" },
         ACTOR, undefined, ENC_ENV,
      );
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.updatedKeys).toContain("BASE_URL");
      const resolved = await resolveProviderConfig("pathao", db, ENC_ENV);
      expect((resolved.config as PathaoConfig).baseUrl).toBe(
         "https://courier-api-sandbox.pathao.com",
      );
   });

   it("fails with 503 when the encryption key is missing or invalid", async () => {
      const db = makeDb();
      const missing = await saveProviderCredentials(
         db, "pathao", { values: { ...PATHAO_VALUES } }, ACTOR, undefined, {},
      );
      expect(missing.ok).toBe(false);
      if (!missing.ok) {
         expect(missing.status).toBe(503);
         expect(missing.code).toBe("ENCRYPTION_UNAVAILABLE");
      }
      const invalid = await saveProviderCredentials(
         db, "pathao", { values: { ...PATHAO_VALUES } }, ACTOR, undefined,
         { COURIER_ENCRYPTION_KEY: "bogus" },
      );
      expect(invalid.ok).toBe(false);
      if (!invalid.ok) expect(invalid.status).toBe(503);
      expect(db.rows.size).toBe(0);
   });

   it("writes a secret-free audit entry: provider, operation, key NAMES only", async () => {
      const db = makeDb();
      await saveProviderCredentials(
         db, "pathao", { values: { ...PATHAO_VALUES } }, ACTOR, undefined, ENC_ENV,
      );
      expect(db.audits).toHaveLength(1);
      const entry = db.audits[0];
      expect(entry.entityType).toBe("COURIER_CREDENTIAL");
      expect(entry.entityId).toBe("pathao");
      expect(entry.changes).toEqual({
         provider: "pathao",
         operation: "credentials_created",
         updatedKeys: [
            "PATHAO_CLIENT_ID", "PATHAO_CLIENT_SECRET", "PATHAO_PASSWORD",
            "PATHAO_STORE_ID", "PATHAO_USERNAME",
         ],
      });
      const serialized = JSON.stringify(db.audits);
      for (const secret of Object.values(PATHAO_VALUES).filter((v) => v.length > 4)) { // short ids like store "42" can occur by chance in hashes/dates
         expect(serialized).not.toContain(secret);
      }
      // No from/to diff structure anywhere in the changes payload.
      expect(Object.keys(entry.changes).sort()).toEqual([
         "operation", "provider", "updatedKeys",
      ]);
      expect(serialized).not.toContain(db.rows.get("pathao").payload);
   });
});

describe("resolution precedence and health axes", () => {
   it("a complete database set wins over the environment, wholesale", async () => {
      const db = makeDb();
      seedRow(db, "pathao", PATHAO_VALUES);
      const env = { ...ENC_ENV, ...PATHAO_ENV };
      const resolved = await resolveProviderConfig("pathao", db, env);
      expect(resolved.source).toBe("database");
      const config = resolved.config as PathaoConfig;
      expect(config.clientId).toBe("cid-db");
      expect(config.password).toBe("p@ss-db");
   });

   it("an incomplete database set falls back to env — and stays visible", async () => {
      const db = makeDb();
      const { PATHAO_PASSWORD, ...partial } = PATHAO_VALUES;
      void PATHAO_PASSWORD;
      seedRow(db, "pathao", partial);
      const env = { ...ENC_ENV, ...PATHAO_ENV };
      const health = await resolveProviderHealth("pathao", db, env);
      expect(health.effectiveSource).toBe("environment");
      expect(health.effectiveConfigured).toBe(true);
      expect(health.stored.health).toBe("incomplete");
      expect(health.stored.missingKeys).toEqual(["PATHAO_PASSWORD"]);
      const resolved = await resolveProviderConfig("pathao", db, env);
      expect((resolved.config as PathaoConfig).clientId).toBe("cid-env");
   });

   it("an undecryptable record falls back to env but its health is reported", async () => {
      const db = makeDb();
      db.rows.set("pathao", {
         provider: "pathao",
         payload: "v1.corrupted.payload.here",
         updatedById: null,
         updatedByLabel: null,
         createdAt: new Date(),
         updatedAt: new Date(),
      });
      const env = { ...ENC_ENV, ...PATHAO_ENV };
      const health = await resolveProviderHealth("pathao", db, env);
      expect(health.stored.health).toBe("undecryptable");
      expect(health.effectiveSource).toBe("environment");
      expect(health.effectiveConfigured).toBe(true);
   });

   it("a stored record with an untrusted base URL is not used", async () => {
      const db = makeDb();
      seedRow(db, "pathao", { ...PATHAO_VALUES, BASE_URL: "https://evil.example.com" });
      const health = await resolveProviderHealth("pathao", db, ENC_ENV);
      expect(health.stored.health).toBe("ok");
      expect(health.stored.baseUrlTrusted).toBe(false);
      expect(health.effectiveSource).toBe("none");
      const resolved = await resolveProviderConfig("pathao", db, ENC_ENV);
      expect(resolved.config).toBeNull();
   });

   it("an untrusted ENV base URL blocks the env source too", async () => {
      const db = makeDb();
      const env = { ...PATHAO_ENV, PATHAO_BASE_URL: "https://evil.example.com" };
      const health = await resolveProviderHealth("pathao", db, env);
      expect(health.effectiveSource).toBe("none");
      expect(health.effectiveConfigured).toBe(false);
      expect(health.effectiveBaseUrlTrusted).toBe(false);
      expect(health.effectiveBaseUrl).toBe("https://evil.example.com");
   });

   it("reports encryption-unavailable stored health when the key is gone", async () => {
      const db = makeDb();
      seedRow(db, "pathao", PATHAO_VALUES);
      const health = await resolveProviderHealth("pathao", db, { ...PATHAO_ENV });
      expect(health.stored.health).toBe("encryption-unavailable");
      expect(health.effectiveSource).toBe("environment");
   });

   it("health output never contains secret values", async () => {
      const db = makeDb();
      seedRow(db, "pathao", PATHAO_VALUES);
      const health = await resolveProviderHealth("pathao", db, ENC_ENV);
      const serialized = JSON.stringify(health);
      for (const secret of Object.values(PATHAO_VALUES).filter((v) => v.length > 4)) { // short ids like store "42" can occur by chance in hashes/dates
         expect(serialized).not.toContain(secret);
      }
      expect(serialized).not.toContain(db.rows.get("pathao").payload);
   });
});

describe("undecryptable records are never overwritten automatically", () => {
   it("health checks and rotation attempts leave the row untouched", async () => {
      const db = makeDb();
      const original = "v1.corrupted.payload.here";
      db.rows.set("pathao", {
         provider: "pathao",
         payload: original,
         updatedById: null,
         updatedByLabel: null,
         createdAt: new Date(),
         updatedAt: new Date(),
      });
      await resolveProviderHealth("pathao", db, ENC_ENV);
      const rotated = await maybeReencryptStored(db, "pathao", ACTOR, undefined, ENC_ENV);
      expect(rotated).toBe(false);
      expect(db.rows.get("pathao").payload).toBe(original);
   });

   it("a partial save against an undecryptable record is refused", async () => {
      const db = makeDb();
      db.rows.set("pathao", {
         provider: "pathao",
         payload: "v1.corrupted.payload.here",
         updatedById: null,
         updatedByLabel: null,
         createdAt: new Date(),
         updatedAt: new Date(),
      });
      const result = await saveProviderCredentials(
         db, "pathao", { values: { PATHAO_PASSWORD: "only-this" } }, ACTOR, undefined, ENC_ENV,
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.status).toBe(400);
      expect(db.rows.get("pathao").payload).toBe("v1.corrupted.payload.here");
   });

   it("only an explicit COMPLETE save replaces an undecryptable record", async () => {
      const db = makeDb();
      db.rows.set("pathao", {
         provider: "pathao",
         payload: "v1.corrupted.payload.here",
         updatedById: null,
         updatedByLabel: null,
         createdAt: new Date(),
         updatedAt: new Date(),
      });
      const result = await saveProviderCredentials(
         db, "pathao", { values: { ...PATHAO_VALUES } }, ACTOR, undefined, ENC_ENV,
      );
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.operation).toBe("credentials_replaced");
      const health = await resolveProviderHealth("pathao", db, ENC_ENV);
      expect(health.stored.health).toBe("ok");
   });
});

describe("key rotation with compare-and-swap re-encryption", () => {
   it("re-encrypts a previous-key record under the current key", async () => {
      const db = makeDb();
      const oldPayload = seedRow(db, "pathao", PATHAO_VALUES, ENC_ENV); // under KEY_A
      const rotatedEnv = {
         COURIER_ENCRYPTION_KEY: KEY_B,
         COURIER_ENCRYPTION_KEY_PREVIOUS: KEY_A,
      };
      const healthBefore = await resolveProviderHealth("pathao", db, rotatedEnv);
      expect(healthBefore.stored.keyVersion).toBe("previous");

      // logAuditStandalone writes through the real client and
      // swallows its own failure — silence its console noise.
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const done = await maybeReencryptStored(db, "pathao", ACTOR, undefined, rotatedEnv);
      spy.mockRestore();
      expect(done).toBe(true);

      const row = db.rows.get("pathao");
      expect(row.payload).not.toBe(oldPayload);
      // Now readable with ONLY the current key.
      const healthAfter = await resolveProviderHealth("pathao", db, {
         COURIER_ENCRYPTION_KEY: KEY_B,
      });
      expect(healthAfter.stored.health).toBe("ok");
      expect(healthAfter.stored.keyVersion).toBe("current");
   });

   it("a compare-and-swap conflict leaves the concurrent value in place", async () => {
      const db = makeDb();
      seedRow(db, "pathao", PATHAO_VALUES, ENC_ENV);
      const rotatedEnv = {
         COURIER_ENCRYPTION_KEY: KEY_B,
         COURIER_ENCRYPTION_KEY_PREVIOUS: KEY_A,
      };
      // Simulate a concurrent save winning the race: updateMany
      // matches on the old payload and reports no write.
      db.courierCredential.updateMany = async () => ({ count: 0 });
      const concurrentPayload = db.rows.get("pathao").payload;
      const done = await maybeReencryptStored(db, "pathao", ACTOR, undefined, rotatedEnv);
      expect(done).toBe(false);
      expect(db.rows.get("pathao").payload).toBe(concurrentPayload);
   });

   it("does nothing when the record already uses the current key", async () => {
      const db = makeDb();
      const payload = seedRow(db, "pathao", PATHAO_VALUES, ENC_ENV);
      const done = await maybeReencryptStored(db, "pathao", ACTOR, undefined, ENC_ENV);
      expect(done).toBe(false);
      expect(db.rows.get("pathao").payload).toBe(payload);
   });
});

describe("validate-before-save + masked hints", () => {
   it("invalid replacement credentials do not overwrite existing", async () => {
      const db = makeDb();
      await saveProviderCredentials(
         db, "steadfast",
         { values: { STEADFAST_API_KEY: "key-old-1234", STEADFAST_SECRET_KEY: "secret-old" } },
         ACTOR, undefined, ENC_ENV,
      );
      const before = db.rows.get("steadfast").payload;
      const result = await saveWithValidation(
         db, "steadfast",
         { values: { STEADFAST_API_KEY: "key-bad-9999" } },
         ACTOR, undefined, ENC_ENV,
         async () => { throw new Error("rejected"); },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe("CREDENTIAL_VALIDATION_FAILED");
      expect(db.rows.get("steadfast").payload).toBe(before);
   });

   it("valid credentials save; blank fields preserve and skip validation", async () => {
      const db = makeDb();
      const verify = vi.fn(async () => {});
      const created = await saveWithValidation(
         db, "steadfast",
         { values: { STEADFAST_API_KEY: "key-new-5678", STEADFAST_SECRET_KEY: "secret-new" } },
         ACTOR, undefined, ENC_ENV, verify,
      );
      expect(created.ok).toBe(true);
      expect(verify).toHaveBeenCalledTimes(1);
      const blank = await saveWithValidation(
         db, "steadfast", { values: {} }, ACTOR, undefined, ENC_ENV, verify,
      );
      expect(blank.ok).toBe(true);
      expect(verify).toHaveBeenCalledTimes(1);
      const health = await resolveProviderHealth("steadfast", db, ENC_ENV);
      expect(health.maskedHints.STEADFAST_API_KEY).toBe("••••••••5678");
      expect(JSON.stringify(health)).not.toContain("key-new-5678");
      expect(JSON.stringify(health)).not.toContain("secret-new");
   });

   it("mask hint never exposes short values", () => {
      expect(maskCredentialHint("abc")).toBe("••••••••");
      expect(maskCredentialHint("abcdefgh")).toBe("••••••••"); // short (<12) fully masked
      expect(maskCredentialHint("abcdefghijkl")).toBe("••••••••ijkl");
      expect(maskCredentialHint("a-very-long-password-value", "PATHAO_PASSWORD")).toBe("••••••••");
   });
});

describe("secret key protection (hardening)", () => {
   it("reveal never returns secret keys, only non-sensitive values", async () => {
      const db = makeDb();
      await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-visible-1234", STEADFAST_SECRET_KEY: "top-secret-value" } },
         ACTOR, undefined, ENC_ENV);
      const revealed = await getStoredCredentialValues("steadfast", db, ENC_ENV);
      expect(revealed).toEqual({});
      expect(JSON.stringify(revealed)).not.toContain("api-visible-1234");
      expect(JSON.stringify(revealed)).not.toContain("top-secret-value");
      await saveProviderCredentials(db, "pathao", { values: PATHAO_VALUES }, ACTOR, undefined, ENC_ENV);
      const pathao = await getStoredCredentialValues("pathao", db, ENC_ENV);
      expect(Object.keys(pathao).sort()).toEqual(["PATHAO_CLIENT_ID", "PATHAO_STORE_ID", "PATHAO_USERNAME"]);
      expect(JSON.stringify(pathao)).not.toContain(PATHAO_VALUES.PATHAO_CLIENT_SECRET);
      expect(JSON.stringify(pathao)).not.toContain(PATHAO_VALUES.PATHAO_PASSWORD);
   });

   it("omitted or empty secret preserves the stored secret", async () => {
      const db = makeDb();
      await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-key-1", STEADFAST_SECRET_KEY: "keep-me-secret" } },
         ACTOR, undefined, ENC_ENV);
      await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-key-2", STEADFAST_SECRET_KEY: "" } },
         ACTOR, undefined, ENC_ENV);
      const resolved = await resolveProviderConfig("steadfast", db, ENC_ENV);
      expect(resolved?.config).toMatchObject({ apiKey: "api-key-2", secretKey: "keep-me-secret" });
   });

   it("new secret is encrypted at rest and resolves correctly", async () => {
      const db = makeDb();
      await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-key-1", STEADFAST_SECRET_KEY: "brand-new-secret" } },
         ACTOR, undefined, ENC_ENV);
      const row = db.rows.get("steadfast");
      expect(row.payload).not.toContain("brand-new-secret");
      expect(row.payload.startsWith("v1.")).toBe(true);
      const resolved = await resolveProviderConfig("steadfast", db, ENC_ENV);
      expect(resolved?.config).toMatchObject({ secretKey: "brand-new-secret" });
      expect(JSON.stringify(db.audits)).not.toContain("brand-new-secret");
   });
});

describe("connection verification invalidation (Batch C)", () => {
   const seedVerified = (db: any, adapterId = "steadfast") => {
      db.providerRows.set(adapterId, {
         adapterId,
         lastTestAt: new Date("2026-12-01T00:00:00Z"),
         lastTestOk: true,
         lastTestMessage: "ok",
      });
      return db.providerRows.get(adapterId);
   };
   const seedSteadfast = async (db: any) => {
      await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-old-1234", STEADFAST_SECRET_KEY: "secret-old" } },
         ACTOR, undefined, ENC_ENV);
   };

   it("1. successful credential update invalidates previous verification", async () => {
      const db = makeDb();
      await seedSteadfast(db);
      const row = seedVerified(db);
      const result = await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-new-5678" } }, ACTOR, undefined, ENC_ENV);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.verificationInvalidated).toBe(true);
      expect(row.lastTestOk).toBeNull();
      expect(row.lastTestAt).toBeNull();
      expect(row.lastTestMessage).toBeNull();
   });

   it("1b. base URL change invalidates; identical/blank save preserves", async () => {
      const db = makeDb();
      await seedSteadfast(db);
      const row = seedVerified(db);
      const blank = await saveProviderCredentials(db, "steadfast",
         { values: {} }, ACTOR, undefined, ENC_ENV);
      expect(blank.ok && blank.verificationInvalidated).toBe(false);
      expect(row.lastTestOk).toBe(true);
      const same = await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-old-1234" } }, ACTOR, undefined, ENC_ENV);
      expect(same.ok && same.verificationInvalidated).toBe(false);
      expect(row.lastTestOk).toBe(true);
      const moved = await saveProviderCredentials(db, "steadfast",
         { values: {}, baseUrl: "https://portal.packzy.com/api/v1" },
         ACTOR, undefined, ENC_ENV);
      // Stored set had no explicit base URL, so setting one is a
      // connection-configuration change.
      expect(moved.ok && moved.verificationInvalidated).toBe(true);
      expect(row.lastTestOk).toBeNull();
   });

   it("2. failed credential update preserves previous verification", async () => {
      const db = makeDb();
      await seedSteadfast(db);
      const row = seedVerified(db);
      const result = await saveWithValidation(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-rejected" } }, ACTOR, undefined, ENC_ENV,
         async () => { throw new Error("provider said no"); });
      expect(result.ok).toBe(false);
      expect(row.lastTestOk).toBe(true);
      expect(row.lastTestMessage).toBe("ok");
      const resolved = await resolveProviderConfig("steadfast", db, ENC_ENV);
      expect(resolved?.config).toMatchObject({ apiKey: "api-old-1234" });
   });

   it("3. saving credentials never marks a provider verified", async () => {
      const db = makeDb();
      db.providerRows.set("steadfast", {
         adapterId: "steadfast", lastTestAt: null, lastTestOk: null, lastTestMessage: null,
      });
      const result = await saveProviderCredentials(db, "steadfast",
         { values: { STEADFAST_API_KEY: "api-key-1", STEADFAST_SECRET_KEY: "secret-key-1" } },
         ACTOR, undefined, ENC_ENV);
      expect(result.ok).toBe(true);
      expect(db.providerRows.get("steadfast").lastTestOk).toBeNull();
   });

   it("4. successful connection test establishes verification", async () => {
      const db = makeDb();
      const row = seedVerified(db);
      row.lastTestOk = null; row.lastTestAt = null; row.lastTestMessage = null;
      await recordConnectionTestResult(db, "steadfast", true, "accepted");
      expect(row.lastTestOk).toBe(true);
      expect(row.lastTestAt).toBeInstanceOf(Date);
      expect(row.lastTestMessage).toBe("accepted");
   });

   it("5. failed connection test leaves provider unverified", async () => {
      const db = makeDb();
      const row = seedVerified(db);
      await recordConnectionTestResult(db, "steadfast", false, "rejected (HTTP 401)");
      expect(row.lastTestOk).toBe(false);
      expect(row.lastTestMessage).toContain("401");
   });

   it("6. credential values never appear in responses, audits or logs", async () => {
      const db = makeDb();
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
         const result = await saveProviderCredentials(db, "steadfast",
            { values: { STEADFAST_API_KEY: "api-never-log-9999", STEADFAST_SECRET_KEY: "secret-never-log" } },
            ACTOR, undefined, ENC_ENV);
         expect(result.ok).toBe(true);
         const surface = JSON.stringify(result) + JSON.stringify(db.audits);
         expect(surface).not.toContain("api-never-log-9999");
         expect(surface).not.toContain("secret-never-log");
         const revealed = await getStoredCredentialValues("steadfast", db, ENC_ENV);
         expect(JSON.stringify(revealed)).not.toContain("never-log");
         expect(logSpy).not.toHaveBeenCalled();
         expect(errSpy).not.toHaveBeenCalled();
      } finally {
         logSpy.mockRestore();
         errSpy.mockRestore();
      }
   });
});
