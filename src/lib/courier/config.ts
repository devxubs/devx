/**
 * Courier provider configuration (Phase 4, D4) — SERVER-SIDE ONLY.
 *
 * This module is the ENVIRONMENT layer: it reads credentials from
 * environment variables only. Phase 2 added a second source —
 * the encrypted CourierCredential store, resolved by
 * credentials.ts, which prefers a complete database set and
 * falls back to this module's env getters wholesale (the two
 * sources are never mixed). Credentials never come from request
 * bodies or code.
 *
 * What may leave the server: provider ids, `configured` booleans,
 * and the NAMES of missing env keys (see getProviderStatus — that
 * is what the admin Settings surface shows). Secret VALUES are
 * only ever returned by getSteadfastConfig / getPathaoConfig for
 * use inside server-side provider calls; they must never be
 * serialized into an API response, a page, or a log line.
 *
 * Do NOT import this module from client components.
 *
 * Env keys (documented in .env.example):
 *   STEADFAST_API_KEY, STEADFAST_SECRET_KEY [, STEADFAST_BASE_URL]
 *   PATHAO_CLIENT_ID, PATHAO_CLIENT_SECRET, PATHAO_USERNAME,
 *   PATHAO_PASSWORD, PATHAO_STORE_ID [, PATHAO_BASE_URL]
 */

export type CourierProviderId = "steadfast" | "pathao";

export interface CourierProviderStatus {
   provider: CourierProviderId;
   label: string;
   configured: boolean;
   /** Env key NAMES still missing — names only, never values. */
   missing: string[];
   /** All required env key NAMES for this provider (public —
    * they are documented in .env.example). Lets the Settings
    * surface show a per-key set/missing checklist. */
   required: string[];
}

interface ProviderSpec {
   id: CourierProviderId;
   label: string;
   requiredEnv: string[];
   baseUrlEnv: string;
   defaultBaseUrl: string;
}

const PROVIDER_SPECS: Record<CourierProviderId, ProviderSpec> = {
   steadfast: {
      id: "steadfast",
      label: "Steadfast",
      requiredEnv: ["STEADFAST_API_KEY", "STEADFAST_SECRET_KEY"],
      baseUrlEnv: "STEADFAST_BASE_URL",
      // Researched base (Packzy portal, "API Documentation V1").
      // Unverified against a live merchant account — D5.
      defaultBaseUrl: "https://portal.packzy.com/api/v1",
   },
   pathao: {
      id: "pathao",
      label: "Pathao",
      requiredEnv: [
         "PATHAO_CLIENT_ID",
         "PATHAO_CLIENT_SECRET",
         "PATHAO_USERNAME",
         "PATHAO_PASSWORD",
         "PATHAO_STORE_ID",
      ],
      baseUrlEnv: "PATHAO_BASE_URL",
      // Production Hermes host (merchant panel / official plugin).
      defaultBaseUrl: "https://api-hermes.pathao.com",
   },
};

export const COURIER_PROVIDER_IDS = Object.keys(
   PROVIDER_SPECS,
) as CourierProviderId[];

// ---------------------------------------------------------------------------
// Provider capabilities and availability tiers (Phase B).
//
// Three concepts stay separate:
//   1. Configured — effective credentials complete, decryptable
//      when database-stored, trusted base URL (the Phase 2
//      resolver's effectiveConfigured; see credentials.ts).
//   2. Verified — a connection test succeeded, where the
//      provider supports one. Informational only; never a
//      selection gate (Steadfast has no verification endpoint).
//   3. Bookable — booking is implemented for the provider AND
//      an explicit admin-controlled enable flag is active.
//
// Successful credential storage is NOT proof of live booking.
// Phase C1 implemented both booking clients (mock-tested only;
// Steadfast's contract is still unverified against a live
// merchant account and there is no Steadfast sandbox). Bookable
// additionally requires the admin-controlled enable switches
// below, which default OFF — live booking stays disabled until
// an admin explicitly enables it (production approval gate).
// ---------------------------------------------------------------------------

export interface CourierProviderCapabilities {
   /** A saved-credential connection test exists for this provider. */
   testSupported: boolean;
   /** A create-consignment client implementation exists. */
   bookingImplemented: boolean;
   /** A consignment status lookup implementation exists. */
   statusSyncImplemented: boolean;
}

export const COURIER_PROVIDER_CAPABILITIES: Record<
   CourierProviderId,
   CourierProviderCapabilities
> = {
   steadfast: {
      // No verification endpoint in the unverified contract (D5).
      testSupported: false,
      // Client implemented; contract NOT verified live (D5).
      bookingImplemented: true,
      statusSyncImplemented: true,
   },
   pathao: {
      // OAuth token issuance doubles as the connection test.
      testSupported: true,
      // Phase C1: create/status implemented against the
      // documented merchant API; status vocabulary partly
      // unverified (see statusMap.ts), sandbox verification
      // pending (Phase C4).
      bookingImplemented: true,
      statusSyncImplemented: true,
   },
};

// ---------------------------------------------------------------------------
// Live-booking enable switches (Phase C1).
//
// Stored in StoreSetting.customConfig, admin-writable only
// (enforced in the settings PUT route). All default OFF: a
// missing or non-boolean value means disabled. Booking requires
// the global master switch AND the provider's own switch.
// ---------------------------------------------------------------------------

export const COURIER_LIVE_BOOKING_KEY = "courierLiveBookingEnabled";
export const COURIER_PROVIDER_BOOKING_KEYS: Record<CourierProviderId, string> = {
   steadfast: "courierBookingEnabledSteadfast",
   pathao: "courierBookingEnabledPathao",
};
export const COURIER_BOOKING_SETTING_KEYS = [
   COURIER_LIVE_BOOKING_KEY,
   ...Object.values(COURIER_PROVIDER_BOOKING_KEYS),
];

export interface CourierBookingSwitches {
   globalEnabled: boolean;
   providerEnabled: Record<CourierProviderId, boolean>;
}

export function resolveBookingSwitches(
   customConfig: unknown,
): CourierBookingSwitches {
   const cfg =
      customConfig &&
      typeof customConfig === "object" &&
      !Array.isArray(customConfig)
         ? (customConfig as Record<string, unknown>)
         : {};
   return {
      globalEnabled: cfg[COURIER_LIVE_BOOKING_KEY] === true,
      providerEnabled: {
         steadfast: cfg[COURIER_PROVIDER_BOOKING_KEYS.steadfast] === true,
         pathao: cfg[COURIER_PROVIDER_BOOKING_KEYS.pathao] === true,
      },
   };
}

/**
 * Tier 3: may this provider receive a live API booking right
 * now? Requires configured credentials, an implemented booking
 * client, the global master switch, and the provider switch.
 */
export function isProviderBookable(
   provider: CourierProviderId,
   configured: boolean,
   switches: CourierBookingSwitches,
): boolean {
   return (
      configured &&
      switches.globalEnabled &&
      switches.providerEnabled[provider] &&
      COURIER_PROVIDER_CAPABILITIES[provider].bookingImplemented
   );
}

type EnvLike = Record<string, string | undefined>;

function readEnv(env: EnvLike, key: string): string | null {
   const value = env[key];
   if (value === undefined || value === null) return null;
   const trimmed = String(value).trim();
   return trimmed ? trimmed : null;
}

/** Names of the required env keys that are absent/blank. Pure. */
export function missingEnvKeys(
   provider: CourierProviderId,
   env: EnvLike = process.env,
): string[] {
   return PROVIDER_SPECS[provider].requiredEnv.filter(
      (key) => !readEnv(env, key),
   );
}

export function isProviderConfigured(
   provider: CourierProviderId,
   env: EnvLike = process.env,
): boolean {
   return missingEnvKeys(provider, env).length === 0;
}

/** Client-safe status: booleans + missing key NAMES only. */
export function getProviderStatus(
   provider: CourierProviderId,
   env: EnvLike = process.env,
): CourierProviderStatus {
   const missing = missingEnvKeys(provider, env);
   return {
      provider,
      label: PROVIDER_SPECS[provider].label,
      configured: missing.length === 0,
      missing,
      required: [...PROVIDER_SPECS[provider].requiredEnv],
   };
}

export function getAllProviderStatuses(
   env: EnvLike = process.env,
): CourierProviderStatus[] {
   return COURIER_PROVIDER_IDS.map((id) => getProviderStatus(id, env));
}

export function getCourierBaseUrl(
   provider: CourierProviderId,
   env: EnvLike = process.env,
): string {
   const spec = PROVIDER_SPECS[provider];
   const override = readEnv(env, spec.baseUrlEnv);
   return (override || spec.defaultBaseUrl).replace(/\/+$/, "");
}

// ---------------------------------------------------------------------------
// Secret-bearing configs — server-side provider calls only.
// Each returns null when the provider is not fully configured, so
// callers can refuse with CourierNotConfiguredError instead of
// ever sending a partial credential set.
// ---------------------------------------------------------------------------

export interface SteadfastConfig {
   apiKey: string;
   secretKey: string;
   baseUrl: string;
}

export function getSteadfastConfig(
   env: EnvLike = process.env,
): SteadfastConfig | null {
   if (!isProviderConfigured("steadfast", env)) return null;
   return {
      apiKey: readEnv(env, "STEADFAST_API_KEY") as string,
      secretKey: readEnv(env, "STEADFAST_SECRET_KEY") as string,
      baseUrl: getCourierBaseUrl("steadfast", env),
   };
}

export interface PathaoConfig {
   clientId: string;
   clientSecret: string;
   username: string;
   password: string;
   storeId: string;
   baseUrl: string;
}

export function getPathaoConfig(
   env: EnvLike = process.env,
): PathaoConfig | null {
   if (!isProviderConfigured("pathao", env)) return null;
   return {
      clientId: readEnv(env, "PATHAO_CLIENT_ID") as string,
      clientSecret: readEnv(env, "PATHAO_CLIENT_SECRET") as string,
      username: readEnv(env, "PATHAO_USERNAME") as string,
      password: readEnv(env, "PATHAO_PASSWORD") as string,
      storeId: readEnv(env, "PATHAO_STORE_ID") as string,
      baseUrl: getCourierBaseUrl("pathao", env),
   };
}
