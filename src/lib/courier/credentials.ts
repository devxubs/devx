/**
 * Courier credential resolution (Phase 2) — SERVER-SIDE ONLY.
 *
 * Resolves each provider's effective credentials from two
 * sources, in order:
 *   1. a COMPLETE credential set stored in the CourierCredential
 *      table (AES-256-GCM encrypted, see crypto.ts), whose base
 *      URL passes the trusted-host policy (baseUrl.ts);
 *   2. the existing environment configuration (config.ts).
 * The two sources are NEVER mixed: a partial or unreadable
 * database set is ignored as a whole rather than topped up from
 * env, so the effective set is always honestly describable as
 * coming from exactly one place.
 *
 * Health is reported on THREE separate axes (admin surface):
 * the effective source, the effective required-key completeness,
 * and the database stored health — an env fallback never hides
 * a broken stored record.
 *
 * Secret VALUES leave this module only inside the typed config
 * objects consumed by server-side provider calls. The health
 * projection below contains names, booleans and timestamps only.
 */
import { createHash } from "crypto";
import { prisma } from "../prisma";
import {
   COURIER_PROVIDER_IDS,
   getCourierBaseUrl,
   getProviderStatus,
   missingEnvKeys,
   type CourierProviderId,
   type EcourierConfig,
   type PathaoConfig,
   type RedxConfig,
   type SteadfastConfig,
   type TaratariConfig,
} from "./config";
import {
   CourierCryptoError,
   decryptCourierPayload,
   encryptCourierPayload,
   getCourierEncryptionStatus,
} from "./crypto";
import { courierEnvironmentForBaseUrl, validateCourierBaseUrl, type CourierEnvironment } from "./baseUrl";
import { resetPathaoTokenCache, verifyPathaoCredentials } from "./pathao";
import { verifySteadfastCredentials } from "./steadfast";
import { verifyRedxCredentials } from "./redx";
import { verifyEcourierCredentials } from "./ecourier";
import { verifyTaratariCredentials } from "./taratari";
import { CourierApiError } from "./errors";
import { invalidateConnectionVerification } from "./providers";
import { computeVerificationFingerprint } from "./verification";
import {
   logAudit,
   logAuditStandalone,
   type AuditActor,
   type AuditRequestContext,
} from "../audit";

type EnvLike = Record<string, string | undefined>;
type DbLike = any;

export type StoredHealth =
   | "not-stored"
   | "ok"
   | "incomplete"
   | "undecryptable"
   | "encryption-unavailable";

export type EffectiveSource = "database" | "environment" | "none";

export type AnyCourierConfig =
   | SteadfastConfig
   | PathaoConfig
   | RedxConfig
   | EcourierConfig
   | TaratariConfig;

const BASE_URL_VALUE_KEY = "BASE_URL";
// JWT access tokens (REDX) can exceed 512 chars.
const MAX_VALUE_LENGTH = 2048;
/** Floor for newly submitted secret values (see save path). */
export const MIN_SECRET_LENGTH = 6;

function baseUrlEnvKey(provider: CourierProviderId): string {
   return provider === "steadfast"
      ? "STEADFAST_BASE_URL"
      : provider === "redx"
        ? "REDX_BASE_URL"
        : provider === "ecourier"
          ? "ECOURIER_BASE_URL"
          : provider === "taratari"
            ? "TARATARI_BASE_URL"
            : "PATHAO_BASE_URL";
}

function requiredKeys(provider: CourierProviderId): string[] {
   return getProviderStatus(provider, {}).required;
}

function defaultBaseUrl(provider: CourierProviderId): string {
   return getCourierBaseUrl(provider, {});
}

function envValues(
   provider: CourierProviderId,
   env: EnvLike,
): Record<string, string> {
   const values: Record<string, string> = {};
   for (const key of requiredKeys(provider)) {
      const raw = env[key];
      if (typeof raw === "string" && raw.trim()) values[key] = raw.trim();
   }
   const base = env[baseUrlEnvKey(provider)];
   if (typeof base === "string" && base.trim()) {
      values[BASE_URL_VALUE_KEY] = base.trim().replace(/\/+$/, "");
   }
   return values;
}

function buildTypedConfig(
   provider: CourierProviderId,
   values: Record<string, string>,
   baseUrl: string,
): AnyCourierConfig {
   if (provider === "steadfast") {
      return {
         apiKey: values.STEADFAST_API_KEY,
         secretKey: values.STEADFAST_SECRET_KEY,
         baseUrl,
      };
   }
   if (provider === "redx") {
      return { accessToken: values.REDX_ACCESS_TOKEN, baseUrl };
   }
   if (provider === "ecourier") {
      return {
         apiKey: values.ECOURIER_API_KEY,
         apiSecret: values.ECOURIER_API_SECRET,
         userId: values.ECOURIER_USER_ID,
         packageCode: values.ECOURIER_PACKAGE_CODE,
         baseUrl,
      };
   }
   if (provider === "taratari") {
      return {
         apiKey: values.TARATARI_API_KEY,
         secretKey: values.TARATARI_SECRET_KEY,
         baseUrl,
      };
   }
   return {
      clientId: values.PATHAO_CLIENT_ID,
      clientSecret: values.PATHAO_CLIENT_SECRET,
      username: values.PATHAO_USERNAME,
      password: values.PATHAO_PASSWORD,
      storeId: values.PATHAO_STORE_ID,
      baseUrl,
   };
}

// ---------------------------------------------------------------------------
// Stored record loading
// ---------------------------------------------------------------------------

interface StoredRecord {
   present: boolean;
   health: StoredHealth;
   /** Decrypted values (required keys + optional BASE_URL). */
   values: Record<string, string> | null;
   missingKeys: string[];
   keyVersion: "current" | "previous" | null;
   underPreviousKey: boolean;
   /** The base URL stored in the payload passed the trusted-host policy. */
   baseUrlTrusted: boolean | null;
   rawPayload: string | null;
   updatedAt: Date | null;
   updatedByLabel: string | null;
}

const NOT_STORED: StoredRecord = {
   present: false,
   health: "not-stored",
   values: null,
   missingKeys: [],
   keyVersion: null,
   underPreviousKey: false,
   baseUrlTrusted: null,
   rawPayload: null,
   updatedAt: null,
   updatedByLabel: null,
};

async function loadStored(
   db: DbLike,
   provider: CourierProviderId,
   env: EnvLike,
): Promise<StoredRecord> {
   let row: any;
   try {
      row = await db.courierCredential.findUnique({
         where: { provider },
      });
   } catch {
      // The table does not exist yet (code deployed before the
      // owner's `prisma db push`) or the store is unreachable:
      // resolution degrades to the environment layer instead of
      // breaking the caller. The admin health surface reports
      // this as "not-stored" until the table exists.
      return NOT_STORED;
   }
   if (!row) return NOT_STORED;
   const base: StoredRecord = {
      ...NOT_STORED,
      present: true,
      rawPayload: typeof row.payload === "string" ? row.payload : null,
      updatedAt: row.updatedAt ?? null,
      updatedByLabel: row.updatedByLabel ?? null,
   };
   const keyStatus = getCourierEncryptionStatus(env);
   if (!keyStatus.keyValid) {
      // Missing and invalid keys both land here; the GET surface
      // distinguishes them via the encryption status block.
      return { ...base, health: "encryption-unavailable" };
   }
   let plaintext: string;
   let underPreviousKey = false;
   try {
      const decrypted = decryptCourierPayload(String(row.payload ?? ""), env);
      plaintext = decrypted.plaintext;
      underPreviousKey = decrypted.underPreviousKey;
   } catch {
      return { ...base, health: "undecryptable" };
   }
   let parsed: unknown;
   try {
      parsed = JSON.parse(plaintext);
   } catch {
      return { ...base, health: "undecryptable" };
   }
   if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...base, health: "undecryptable" };
   }
   const values: Record<string, string> = {};
   for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) values[key] = value;
   }
   const missing = requiredKeys(provider).filter((key) => !values[key]);
   const storedBase = values[BASE_URL_VALUE_KEY];
   return {
      ...base,
      health: missing.length > 0 ? "incomplete" : "ok",
      values,
      missingKeys: missing,
      keyVersion: underPreviousKey ? "previous" : "current",
      underPreviousKey,
      baseUrlTrusted: storedBase
         ? validateCourierBaseUrl(provider, storedBase).ok
         : null,
   };
}

function dbUsable(stored: StoredRecord): boolean {
   return stored.health === "ok" && stored.baseUrlTrusted !== false;
}

// ---------------------------------------------------------------------------
// Health projection (secret-free — safe for the admin API)
// ---------------------------------------------------------------------------

export interface ProviderCredentialHealth {
   provider: CourierProviderId;
   label: string;
   effectiveSource: EffectiveSource;
   effectiveConfigured: boolean;
   effectiveMissingKeys: string[];
   effectiveBaseUrl: string;
   effectiveBaseUrlTrusted: boolean;
   /** sandbox | live | unknown, from the effective base URL host. */
   environment: CourierEnvironment;
   /**
    * True when no stored record exists but a complete env set is
    * effective, so the first in-app save would seed (copy) those
    * env values into the encrypted store. Disclosed so an admin
    * is never surprised that env secrets were persisted.
    */
   envSeedOnFirstSave: boolean;
   /**
    * Opaque hash of effective base URL + store/account identity,
    * for charge-quote cache scoping only. Server-internal: the
    * credentials route strips it before responding.
    */
   cacheScope: string;
   /** Per-key masked hint (last 4 chars) for admin UI; never the value. */
   maskedHints: Record<string, string>;
   stored: {
      present: boolean;
      health: StoredHealth;
      missingKeys: string[];
      keyVersion: "current" | "previous" | null;
      baseUrlTrusted: boolean | null;
      updatedAt: string | null;
      updatedByLabel: string | null;
   };
}

export async function resolveProviderHealth(
   provider: CourierProviderId,
   db: DbLike = prisma,
   env: EnvLike = process.env,
): Promise<ProviderCredentialHealth> {
   const stored = await loadStored(db, provider, env);
   const envMissing = missingEnvKeys(provider, env);
   const envBase = getCourierBaseUrl(provider, env);
   const envBaseTrusted = validateCourierBaseUrl(provider, envBase).ok;
   const envComplete = envMissing.length === 0;

   let source: EffectiveSource = "none";
   let effectiveBaseUrl = envBase;
   let effectiveBaseUrlTrusted = envBaseTrusted;
   let effectiveMissingKeys: string[] = envMissing;
   if (dbUsable(stored) && stored.values) {
      source = "database";
      effectiveBaseUrl =
         stored.values[BASE_URL_VALUE_KEY] ?? defaultBaseUrl(provider);
      effectiveBaseUrlTrusted = true;
      effectiveMissingKeys = [];
   } else if (envComplete && envBaseTrusted) {
      source = "environment";
      effectiveMissingKeys = [];
   } else if (envComplete && !envBaseTrusted) {
      // Keys are complete but the env base URL is untrusted:
      // there is no usable effective config, and the untrusted
      // URL is the thing to show the admin.
      source = "none";
      effectiveMissingKeys = [];
   }

   const effectiveValues =
      source === "database" && stored.values
         ? stored.values
         : source === "environment"
           ? envValues(provider, env)
           : {};
   const maskedHints: Record<string, string> = {};
   for (const key of requiredKeys(provider)) {
      const value = effectiveValues[key];
      if (value) maskedHints[key] = maskCredentialHint(value, key);
   }
   const storeIdentity = [
      effectiveValues.PATHAO_STORE_ID ?? "",
      effectiveValues.ECOURIER_USER_ID ?? "",
      effectiveValues.ECOURIER_PACKAGE_CODE ?? "",
   ].join("|");
   const cacheScope = createHash("sha256")
      .update(
         `${provider}|${source}|${effectiveBaseUrl}|${storeIdentity}|${stored.updatedAt ? new Date(stored.updatedAt).toISOString() : ""}`,
      )
      .digest("hex")
      .slice(0, 16);

   return {
      provider,
      label: getProviderStatus(provider, env).label,
      maskedHints,
      effectiveSource: source,
      effectiveConfigured: source !== "none",
      effectiveMissingKeys,
      effectiveBaseUrl,
      effectiveBaseUrlTrusted,
      environment: courierEnvironmentForBaseUrl(effectiveBaseUrl),
      envSeedOnFirstSave: !stored.present && envComplete && envBaseTrusted,
      cacheScope,
      stored: {
         present: stored.present,
         health: stored.health,
         missingKeys: stored.missingKeys,
         keyVersion: stored.keyVersion,
         baseUrlTrusted: stored.baseUrlTrusted,
         updatedAt: stored.updatedAt
            ? new Date(stored.updatedAt).toISOString()
            : null,
         updatedByLabel: stored.updatedByLabel,
      },
   };
}

export async function getAllProviderHealth(
   db: DbLike = prisma,
   env: EnvLike = process.env,
): Promise<ProviderCredentialHealth[]> {
   return Promise.all(
      COURIER_PROVIDER_IDS.map((id) =>
         resolveProviderHealth(id, db, env),
      ),
   );
}

export interface ConfiguredApiProvider {
   provider: CourierProviderId;
   label: string;
}

/**
 * Phase B availability (tier 1, "configured"): the API providers
 * whose EFFECTIVE credentials pass the resolver — complete set,
 * decryptable when database-stored, trusted base URL. An
 * unreadable/incomplete stored set still counts when a complete
 * environment fallback is effective, and never counts on its
 * own. Returns ids and labels only: no source, no missing key
 * names, no stored-health detail — safe for order staff.
 * Configured does NOT mean verified or bookable (see config.ts).
 */
export async function getConfiguredApiProviders(
   db: DbLike = prisma,
   env: EnvLike = process.env,
): Promise<ConfiguredApiProvider[]> {
   const health = await getAllProviderHealth(db, env);
   return health
      .filter((entry) => entry.effectiveConfigured)
      .map((entry) => ({ provider: entry.provider, label: entry.label }));
}

// ---------------------------------------------------------------------------
// Effective secret-bearing config (server-side provider calls only)
// ---------------------------------------------------------------------------

export interface ResolvedCourierConfig {
   config: AnyCourierConfig | null;
   source: EffectiveSource;
   /** Set when a stored record exists but cannot be used. */
   storedHealth: StoredHealth;
}

export async function resolveProviderConfig(
   provider: CourierProviderId,
   db: DbLike = prisma,
   env: EnvLike = process.env,
): Promise<ResolvedCourierConfig> {
   const stored = await loadStored(db, provider, env);
   if (dbUsable(stored) && stored.values) {
      return {
         config: buildTypedConfig(
            provider,
            stored.values,
            stored.values[BASE_URL_VALUE_KEY] ?? defaultBaseUrl(provider),
         ),
         source: "database",
         storedHealth: stored.health,
      };
   }
   const values = envValues(provider, env);
   const envBase = getCourierBaseUrl(provider, env);
   const complete = requiredKeys(provider).every((key) => values[key]);
   if (complete && validateCourierBaseUrl(provider, envBase).ok) {
      return {
         config: buildTypedConfig(provider, values, envBase),
         source: "environment",
         storedHealth: stored.health,
      };
   }
   return { config: null, source: "none", storedHealth: stored.health };
}

/**
 * Fingerprint of the provider's CURRENT effective configuration
 * (Batch 2), or null when unconfigured or the verification
 * HMAC key is missing/invalid (fail closed). Server-internal:
 * the fingerprint must never leave the server — callers expose
 * only the derived verified boolean.
 */
export async function resolveVerificationFingerprint(
   provider: CourierProviderId,
   db: DbLike = prisma,
   env: EnvLike = process.env,
): Promise<{ configured: boolean; source: EffectiveSource; fingerprint: string | null }> {
   const resolved = await resolveProviderConfig(provider, db, env);
   if (!resolved.config || resolved.source === "none") {
      return { configured: false, source: resolved.source, fingerprint: null };
   }
   return {
      configured: true,
      source: resolved.source,
      fingerprint: computeVerificationFingerprint(
         provider,
         resolved.source,
         resolved.config as unknown as Record<string, unknown>,
         env,
      ),
   };
}

// ---------------------------------------------------------------------------
// Lazy re-encryption under the current key (rotation)
// ---------------------------------------------------------------------------

/**
 * If the stored record decrypts under the PREVIOUS key, re-encrypt
 * it under the current key — compare-and-swap on the exact
 * ciphertext that was read, so a concurrent save is never
 * overwritten (a missed swap simply leaves the row for the next
 * read). Never touches an undecryptable record. Returns true when
 * a re-encryption was written. Failures are swallowed: rotation
 * can stall, never corrupt, and never break the read that
 * triggered it.
 */
export async function maybeReencryptStored(
   db: DbLike,
   provider: CourierProviderId,
   actor: AuditActor,
   auditCtx?: AuditRequestContext,
   env: EnvLike = process.env,
): Promise<boolean> {
   try {
      const stored = await loadStored(db, provider, env);
      if (!stored.present || !stored.underPreviousKey || !stored.values) {
         return false;
      }
      const newPayload = encryptCourierPayload(
         JSON.stringify(stored.values),
         env,
      );
      const result = await db.courierCredential.updateMany({
         where: { provider, payload: stored.rawPayload },
         data: { payload: newPayload },
      });
      if (!result || result.count !== 1) return false;
      await logAuditStandalone({
         actor,
         action: "UPDATE",
         entityType: "COURIER_CREDENTIAL",
         entityId: provider,
         summary: `${getProviderStatus(provider, env).label} courier credentials re-encrypted under the current key`,
         changes: {
            provider,
            operation: "credentials_reencrypted",
            updatedKeys: [],
         },
         ipAddress: auditCtx?.ipAddress ?? null,
         userAgent: auditCtx?.userAgent ?? null,
      });
      return true;
   } catch {
      return false;
   }
}

// ---------------------------------------------------------------------------
// Saving credentials (PUT)
// ---------------------------------------------------------------------------

/**
 * "••••••••ABCD" — last 4 chars only for long non-password
 * values. Passwords are always fully masked, and any value
 * shorter than 12 chars is fully masked (revealing its last 4
 * would expose a third or more of the secret).
 */
export function maskCredentialHint(value: string, keyName = ""): string {
   if (/password/i.test(keyName) || value.length < 12) return "••••••••";
   return `••••••••${value.slice(-4)}`;
}

export type CredentialVerifier = (
   provider: CourierProviderId,
   config: AnyCourierConfig,
) => Promise<void>;

const defaultVerifier: CredentialVerifier = async (provider, config) => {
   if (provider === "steadfast") {
      await verifySteadfastCredentials(config as SteadfastConfig);
   } else if (provider === "redx") {
      await verifyRedxCredentials(config as RedxConfig);
   } else if (provider === "ecourier") {
      await verifyEcourierCredentials(config as EcourierConfig);
   } else if (provider === "taratari") {
      await verifyTaratariCredentials(config as TaratariConfig);
   } else {
      await verifyPathaoCredentials(config as PathaoConfig);
   }
};

export type SaveCredentialsResult =
   | {
        ok: true;
        operation:
           | "credentials_created"
           | "credentials_updated"
           | "credentials_replaced";
        updatedKeys: string[];
        /** True when this save changed the effective credential /
         * connection configuration and therefore cleared any prior
         * connection verification. Saving never verifies. */
        verificationInvalidated: boolean;
        /** True when this first save copied a complete env set
         * into the encrypted store for keys not re-typed. */
        seededFromEnvironment: boolean;
        health: ProviderCredentialHealth;
     }
   | {
        ok: false;
        status: number;
        error: string;
        code?: string;
        missing?: string[];
     };

export interface SaveCredentialsInput {
   values: Record<string, unknown>;
   /** undefined = leave stored base URL alone; "" = clear to default. */
   baseUrl?: string;
}

export async function saveProviderCredentials(
   db: DbLike,
   provider: CourierProviderId,
   input: SaveCredentialsInput,
   actor: AuditActor,
   auditCtx?: AuditRequestContext,
   env: EnvLike = process.env,
   verify: CredentialVerifier = defaultVerifier,
): Promise<SaveCredentialsResult> {
   const keyStatus = getCourierEncryptionStatus(env);
   if (!keyStatus.keyValid) {
      return {
         ok: false,
         status: 503,
         code: "ENCRYPTION_UNAVAILABLE",
         error:
            "COURIER_ENCRYPTION_KEY is not set or is invalid on the server — in-app credential storage is unavailable.",
      };
   }
   const required = requiredKeys(provider);
   const submitted: Record<string, string> = {};
   for (const [key, value] of Object.entries(input.values ?? {})) {
      if (!required.includes(key)) {
         return {
            ok: false,
            status: 400,
            error: `Unknown credential key "${key}" for ${provider}.`,
         };
      }
      if (typeof value !== "string") {
         return {
            ok: false,
            status: 400,
            error: `Credential "${key}" must be a string.`,
         };
      }
      const trimmed = value.trim();
      if (trimmed.length > MAX_VALUE_LENGTH) {
         return {
            ok: false,
            status: 400,
            error: `Credential "${key}" is too long (max ${MAX_VALUE_LENGTH} characters).`,
         };
      }
      // Minimum length for NEWLY submitted secret values only.
      // Preserved stored values and env-seeded values are never
      // re-judged (a short-but-valid existing key keeps working);
      // non-secret identifiers (client/store/user/package ids,
      // username) are exempt — they can legitimately be short.
      // Passwords are exempt: the provider validation call is
      // the authority on password validity, and a short-but-valid
      // merchant password must not be locked out.
      if (trimmed && SENSITIVE_CREDENTIAL_KEYS.has(key) && !/PASSWORD/.test(key) && trimmed.length < MIN_SECRET_LENGTH) {
         return {
            ok: false,
            status: 400,
            code: "SECRET_TOO_SHORT",
            error: `Credential "${key}" looks too short (minimum ${MIN_SECRET_LENGTH} characters for a secret). Check for a truncated copy-paste; existing saved values are unaffected.`,
         };
      }
      // Empty / whitespace-only means "preserve the existing
      // value" — it is never stored and never listed as updated.
      if (trimmed) submitted[key] = trimmed;
   }

   let baseUrlSubmitted = false;
   let baseUrlValue: string | null = null; // null = clear to default
   if (input.baseUrl !== undefined) {
      if (typeof input.baseUrl !== "string") {
         return { ok: false, status: 400, error: "Base URL must be a string." };
      }
      baseUrlSubmitted = true;
      const trimmed = input.baseUrl.trim();
      if (trimmed) {
         const check = validateCourierBaseUrl(provider, trimmed);
         if (!check.ok) {
            return {
               ok: false,
               status: 400,
               code: "UNTRUSTED_BASE_URL",
               error: `Base URL rejected: ${check.reason}`,
            };
         }
         baseUrlValue = check.url;
      }
   }

   const stored = await loadStored(db, provider, env);
   let operation: "credentials_created" | "credentials_updated" | "credentials_replaced";
   let base: Record<string, string>;
   let seededFromEnvironment = false;
   if (!stored.present) {
      operation = "credentials_created";
      // First save: seed the merge from a complete env set so the
      // admin does not have to re-type keys that already work.
      const envVals = envValues(provider, env);
      base = required.every((key) => envVals[key]) ? envVals : {};
      seededFromEnvironment =
         Object.keys(base).length > 0 &&
         required.some((key) => base[key] && !submitted[key]);
   } else if (stored.health === "undecryptable") {
      // The stored values cannot be read, so nothing can be
      // preserved: the admin must submit a complete set. This
      // explicit save is the ONLY path that replaces an
      // undecryptable record — it is never overwritten
      // automatically.
      operation = "credentials_replaced";
      base = {};
   } else if (stored.health === "encryption-unavailable") {
      // Unreachable (key validity checked above) — fail closed.
      return {
         ok: false,
         status: 503,
         code: "ENCRYPTION_UNAVAILABLE",
         error: "Stored courier credentials cannot be read right now.",
      };
   } else {
      operation = "credentials_updated";
      base = { ...(stored.values ?? {}) };
   }

   const merged: Record<string, string> = { ...base, ...submitted };
   if (baseUrlSubmitted) {
      if (baseUrlValue) merged[BASE_URL_VALUE_KEY] = baseUrlValue;
      else delete merged[BASE_URL_VALUE_KEY];
   }
   const missing = required.filter((key) => !merged[key]);
   if (missing.length > 0) {
      return {
         ok: false,
         status: 400,
         error: `Credential set is incomplete — missing: ${missing.join(", ")}.`,
         missing,
      };
   }

   // Validate-before-save: any newly submitted credential value
   // must pass a safe non-mutating provider check (Steadfast
   // GET /get_balance; Pathao OAuth issue-token; REDX GET /areas;
   // eCourier POST /packages; Taratari GET /get-balance)
   // BEFORE the
   // stored record is touched. Blank-only saves preserve
   // existing values and need no provider call. Failure keeps
   // existing credentials unchanged.
   if (Object.keys(submitted).length > 0) {
      const config = buildTypedConfig(
         provider,
         merged,
         merged[BASE_URL_VALUE_KEY] ?? defaultBaseUrl(provider),
      );
      try {
         await verify(provider, config);
      } catch (error) {
         const detail =
            error instanceof CourierApiError
               ? error.message
               : "Provider validation could not be completed.";
         return {
            ok: false,
            status: 400,
            code: "CREDENTIAL_VALIDATION_FAILED",
            error: `Credentials were not saved — provider validation failed: ${detail}`,
         };
      }
   }

   const payloadValues: Record<string, string> = {};
   for (const key of required) payloadValues[key] = merged[key];
   if (merged[BASE_URL_VALUE_KEY]) {
      payloadValues[BASE_URL_VALUE_KEY] = merged[BASE_URL_VALUE_KEY];
   }

   let payload: string;
   try {
      payload = encryptCourierPayload(JSON.stringify(payloadValues), env);
   } catch (error) {
      if (error instanceof CourierCryptoError) {
         return {
            ok: false,
            status: 503,
            code: "ENCRYPTION_UNAVAILABLE",
            error: "Courier credential encryption is unavailable on the server.",
         };
      }
      throw error;
   }

   const updatedKeys = [
      ...Object.keys(submitted),
      ...(baseUrlSubmitted ? [BASE_URL_VALUE_KEY] : []),
   ].sort();

   // Stale-verification invalidation (Batch C): only an actual
   // change to the effective credential set or base URL clears
   // prior verification. Re-saving identical values, or a
   // blank-only preserve save, leaves it intact. Every failure
   // path above returns before this point, so a failed save can
   // never clear a valid verification.
   const verificationInvalidated =
      Object.entries(submitted).some(([key, value]) => base[key] !== value) ||
      (baseUrlSubmitted &&
         (base[BASE_URL_VALUE_KEY] ?? null) !== baseUrlValue);

   // Compare-and-swap: the write only lands on the exact row
   // state that was read/merged (payload ciphertext for an
   // existing row; create-only when absent). A concurrent save
   // in between yields a 409 instead of silently overwriting
   // the other admin's credentials with a stale merge.
   class CredentialConflict extends Error {}
   try {
   await db.$transaction(async (tx: DbLike) => {
      if (stored.present) {
         const swapped = await tx.courierCredential.updateMany({
            where: { provider, payload: stored.rawPayload },
            data: {
               payload,
               updatedById: actor.id,
               updatedByLabel: actor.label,
            },
         });
         if (!swapped || swapped.count !== 1) throw new CredentialConflict();
      } else if (typeof tx.courierCredential.create === "function") {
         try {
            await tx.courierCredential.create({
               data: {
                  provider,
                  payload,
                  updatedById: actor.id,
                  updatedByLabel: actor.label,
               },
            });
         } catch (err: any) {
            if (err?.code === "P2002") throw new CredentialConflict();
            throw err;
         }
      } else {
         // Test doubles without create(): fall back to upsert.
         await tx.courierCredential.upsert({
            where: { provider },
            create: { provider, payload, updatedById: actor.id, updatedByLabel: actor.label },
            update: { payload, updatedById: actor.id, updatedByLabel: actor.label },
         });
      }
      await logAudit(tx, {
         actor,
         action: "UPDATE",
         entityType: "COURIER_CREDENTIAL",
         entityId: provider,
         summary: `${getProviderStatus(provider, env).label} courier credentials ${operation === "credentials_created" ? "saved" : "updated"} from Settings`,
         // Secret-free by construction: provider, operation and
         // the NAMES of the keys that were set — never values,
         // ciphertext, or per-key content of any kind.
         changes: { provider, operation, updatedKeys, ...(seededFromEnvironment ? { seededFromEnvironment: true } : {}) },
         ipAddress: auditCtx?.ipAddress ?? null,
         userAgent: auditCtx?.userAgent ?? null,
      });
      // Same transaction: verification can never survive a
      // credential change, and a rollback preserves both.
      if (verificationInvalidated) {
         await invalidateConnectionVerification(tx, provider);
      }
   });

   } catch (err) {
      if (err instanceof CredentialConflict) {
         return {
            ok: false,
            status: 409,
            code: "CREDENTIAL_CONFLICT",
            error: "These credentials were changed by someone else while you were editing. Reload and try again — your values were not saved.",
         };
      }
      throw err;
   }

   if (provider === "pathao") {
      // A token cached under the previous credentials must never
      // mask the new ones.
      resetPathaoTokenCache();
   }

   return {
      ok: true,
      operation,
      updatedKeys,
      verificationInvalidated,
      seededFromEnvironment,
      health: await resolveProviderHealth(provider, db, env),
   };
}

/** Keys whose decrypted values must NEVER leave the server. */
export const SENSITIVE_CREDENTIAL_KEYS = new Set([
   "STEADFAST_API_KEY",
   "STEADFAST_SECRET_KEY",
   "PATHAO_CLIENT_SECRET",
   "PATHAO_PASSWORD",
   "REDX_ACCESS_TOKEN",
   "ECOURIER_API_KEY",
   "ECOURIER_API_SECRET",
   "TARATARI_API_KEY",
   "TARATARI_SECRET_KEY",
   // USER_ID is a login ID and PACKAGE_CODE a merchant-assigned
   // code — neither is a secret; both stay revealable like
   // Pathao Client ID / Store ID.
]);

/** Admin-only reveal of NON-SENSITIVE stored values for the Configure
 * modal. Secret keys/passwords are excluded — they stay encrypted at
 * rest and are only ever used server-side. Env values never revealed. */
export async function getStoredCredentialValues(
   provider: CourierProviderId,
   db: DbLike = prisma,
   env: EnvLike = process.env,
): Promise<Record<string, string>> {
   const stored = await loadStored(db, provider, env);
   if (!stored.values) return {};
   const out: Record<string, string> = {};
   for (const key of requiredKeys(provider)) {
      if (SENSITIVE_CREDENTIAL_KEYS.has(key)) continue;
      if (stored.values[key]) out[key] = stored.values[key];
   }
   return out;
}

export { getCourierEncryptionStatus };
