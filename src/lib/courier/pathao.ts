/**
 * Pathao provider (Phase 4 D5, Phase C1) — SERVER-SIDE ONLY.
 *
 * Implemented against the documented Pathao Courier Merchant API
 * (documentation copy researched 2026-11-20, re-verified
 * 2026-12-08; sandbox verification pending Phase C4):
 *   POST {base}/aladdin/api/v1/issue-token        (password + refresh grants)
 *   POST {base}/aladdin/api/v1/orders             (create, single only)
 *   GET  {base}/aladdin/api/v1/orders/{id}/info   (status)
 *   GET  {base}/aladdin/api/v1/city-list
 *   GET  {base}/aladdin/api/v1/cities/{id}/zone-list
 *   GET  {base}/aladdin/api/v1/zones/{id}/area-list
 *   POST {base}/aladdin/api/v1/merchant/price-plan
 *   GET  {base}/aladdin/api/v1/stores
 *
 * Deliberately NOT used: bulk order creation (202 accepted, no
 * consignment IDs returned — unreconcilable per order), and no
 * cancel/return endpoint exists in the documented API, so none
 * is invented here. Duplicate merchant_order_id behavior is
 * undocumented and never relied upon for idempotency.
 *
 * Tokens live ~5 days (expires_in 432000). A single in-process
 * cache is kept; multi-instance deployments re-issue per instance
 * (harmless). On a 401 the cache is dropped and the request is
 * retried once with a fresh token.
 *
 * Safety: with a null config every entry point throws
 * CourierNotConfiguredError BEFORE any network call. Default
 * transport is the Phase 2 SSRF-safe outbound module.
 */
import type { PathaoConfig } from "./config";
import { missingEnvKeys } from "./config";
import type {
   AreaLookupCapableCourierProvider,
   AreaLookupInput,
   ConnectionTestCapableCourierProvider,
   ConsignmentStatusResult,
   CourierProvider,
   CreateConsignmentInput,
   CreateConsignmentResult,
   DeliveryChargeCapableCourierProvider,
   DeliveryChargeInput,
} from "./types";
import { COURIER_CAPABILITY_DECLARATIONS } from "./capabilities";
import {
   CourierApiError,
   CourierError,
   CourierNotConfiguredError,
} from "./errors";
import {
   fetchJsonWithTimeout,
   httpErrorKind,
   isRecord,
   providerMessage,
} from "./http";
import { createSecureCourierFetch } from "./outbound";

const REQUEST_TIMEOUT_MS = 15_000;
// Documented token lifetime is 5 days; used when the response
// omits expires_in.
const FALLBACK_TOKEN_TTL_SECONDS = 5 * 24 * 60 * 60;

type FetchLike = typeof fetch;

interface TokenCache {
   accessToken: string;
   refreshToken: string | null;
   expiresAt: number;
}
let tokenCache: TokenCache | null = null;

/** Test/internal helper — drops the in-process token cache. */
export function resetPathaoTokenCache(): void {
   tokenCache = null;
}

/** Pure parser for the documented issue-token response shape. */
export function parsePathaoTokenResponse(data: unknown): {
   accessToken: string;
   refreshToken: string | null;
   ttlSeconds: number;
} {
   if (!isRecord(data)) {
      throw new CourierApiError(
         "pathao",
         200,
         "Pathao token response was not a JSON object.",
         "invalid_response",
      );
   }
   const accessToken = data.access_token;
   if (typeof accessToken !== "string" || !accessToken.trim()) {
      throw new CourierApiError(
         "pathao",
         200,
         "Pathao token response carried no access_token.",
         "invalid_response",
      );
   }
   const ttlSeconds =
      Number(data.expires_in) > 0
         ? Number(data.expires_in)
         : FALLBACK_TOKEN_TTL_SECONDS;
   return {
      accessToken,
      refreshToken:
         typeof data.refresh_token === "string" && data.refresh_token.trim()
            ? data.refresh_token
            : null,
      ttlSeconds,
   };
}

async function requestToken(
   config: PathaoConfig,
   fetchImpl: FetchLike,
   body: Record<string, string>,
): Promise<TokenCache> {
   const { status, ok, data } = await fetchJsonWithTimeout(
      "pathao",
      fetchImpl,
      `${config.baseUrl}/aladdin/api/v1/issue-token`,
      {
         method: "POST",
         headers: { "Content-Type": "application/json" },
         body: JSON.stringify(body),
      },
      REQUEST_TIMEOUT_MS,
   );
   if (!ok) {
      const message = providerMessage(data);
      throw new CourierApiError(
         "pathao",
         status,
         `Pathao token request failed with HTTP ${status}${message ? `: ${message}` : ""}.`,
         httpErrorKind(status),
      );
   }
   const parsed = parsePathaoTokenResponse(data);
   tokenCache = {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt: Date.now() + parsed.ttlSeconds * 1000,
   };
   return tokenCache;
}

export async function getPathaoAccessToken(
   config: PathaoConfig | null,
   fetchImpl: FetchLike = createSecureCourierFetch("pathao") as unknown as FetchLike,
): Promise<string> {
   if (!config) {
      throw new CourierNotConfiguredError("pathao", missingEnvKeys("pathao"));
   }
   if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) {
      return tokenCache.accessToken;
   }
   // Prefer the refresh grant when a refresh token is cached;
   // fall back to the password grant if refresh is rejected.
   if (tokenCache?.refreshToken) {
      try {
         const refreshed = await requestToken(config, fetchImpl, {
            client_id: config.clientId,
            client_secret: config.clientSecret,
            grant_type: "refresh_token",
            refresh_token: tokenCache.refreshToken,
         });
         return refreshed.accessToken;
      } catch {
         tokenCache = null;
      }
   }
   const issued = await requestToken(config, fetchImpl, {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      username: config.username,
      password: config.password,
      grant_type: "password",
   });
   return issued.accessToken;
}

async function pathaoRequest(
   config: PathaoConfig,
   fetchImpl: FetchLike,
   pathSegment: string,
   init: RequestInit,
   retried = false,
): Promise<unknown> {
   const token = await getPathaoAccessToken(config, fetchImpl);
   const { status, ok, data } = await fetchJsonWithTimeout(
      "pathao",
      fetchImpl,
      `${config.baseUrl}${pathSegment}`,
      {
         ...init,
         headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            ...(init.headers || {}),
         },
      },
      REQUEST_TIMEOUT_MS,
   );
   if (status === 401 && !retried) {
      // Token revoked/expired early: drop cache so the NEXT call
      // re-issues. Retry once ONLY for idempotent GETs (M3) —
      // a POST create is never automatically retried, because
      // duplicate merchant_order_id behavior is undocumented and
      // an uncertain create must stay ambiguous, not duplicated.
      tokenCache = null;
      if ((init.method || "GET").toUpperCase() === "GET") {
         return pathaoRequest(config, fetchImpl, pathSegment, init, true);
      }
      throw new CourierApiError(
         "pathao",
         401,
         "Pathao rejected the request as unauthorized. The booking outcome is uncertain — reconcile in the Pathao panel before any retry.",
         "http",
      );
   }
   if (!ok) {
      const message = providerMessage(data);
      throw new CourierApiError(
         "pathao",
         status,
         `Pathao request failed with HTTP ${status}${message ? `: ${message}` : ""}.`,
         status === 422 ? "provider_rejected" : httpErrorKind(status),
      );
   }
   return data;
}

function dataRecord(data: unknown, what: string): Record<string, any> {
   if (!isRecord(data) || !isRecord(data.data)) {
      throw new CourierApiError(
         "pathao",
         200,
         `Pathao ${what} response carried no data object — the contract may have changed.`,
         "invalid_response",
      );
   }
   return data.data;
}

/** Pure parser for the documented create-order response shape. */
export function parsePathaoCreateResponse(data: unknown): {
   consignmentId: string;
   trackingCode: string;
   deliveryCharge: number | null;
   providerStatus: string | null;
} {
   const body = dataRecord(data, "create-order");
   const rawId = body.consignment_id;
   if (
      (typeof rawId !== "string" && typeof rawId !== "number") ||
      !String(rawId).trim()
   ) {
      throw new CourierApiError(
         "pathao",
         200,
         "Pathao answered but the response carried no consignment_id — the contract may have changed.",
         "invalid_response",
      );
   }
   const fee = Number(body.delivery_fee);
   return {
      consignmentId: String(rawId),
      // Pathao issues no separate tracking code; the consignment
      // ID is the customer-facing reference.
      trackingCode: String(rawId),
      deliveryCharge: Number.isFinite(fee) ? fee : null,
      providerStatus:
         typeof body.order_status === "string" ? body.order_status : null,
   };
}

/** Pure parser for the documented order-info response shape. */
export function parsePathaoStatusResponse(data: unknown): {
   providerStatus: string;
} {
   const body = dataRecord(data, "order-info");
   const status = body.order_status_slug ?? body.order_status;
   if (typeof status !== "string" || !status.trim()) {
      throw new CourierApiError(
         "pathao",
         200,
         "Pathao order-info response carried no order_status — the contract may have changed.",
         "invalid_response",
      );
   }
   return { providerStatus: status };
}

export interface PathaoLocation {
   id: number;
   name: string;
}

function parseLocationList(
   data: unknown,
   idKey: string,
   nameKey: string,
): PathaoLocation[] {
   const body = dataRecord(data, "location-list");
   const rows = Array.isArray(body.data) ? body.data : [];
   return rows
      .filter((row: unknown) => isRecord(row))
      .map((row: Record<string, any>) => ({
         id: Number(row[idKey]),
         name: String(row[nameKey] ?? "").trim(),
      }))
      .filter((loc) => Number.isFinite(loc.id) && loc.name);
}

export function createPathaoProvider(
   config: PathaoConfig | null,
   fetchImpl: FetchLike = createSecureCourierFetch("pathao") as unknown as FetchLike,
): CourierProvider &
   AreaLookupCapableCourierProvider &
   DeliveryChargeCapableCourierProvider &
   ConnectionTestCapableCourierProvider & {
      listCities(): Promise<PathaoLocation[]>;
      listZones(cityId: number): Promise<PathaoLocation[]>;
      listAreas(zoneId: number): Promise<PathaoLocation[]>;
      pricePlan(input: {
         weightKg: number;
         recipientCityId: number;
         recipientZoneId: number;
      }): Promise<{ finalPrice: number | null; raw: unknown }>;
      listStores(): Promise<unknown>;
   } {
   const requireConfig = (): PathaoConfig => {
      if (!config) {
         throw new CourierNotConfiguredError(
            "pathao",
            missingEnvKeys("pathao"),
         );
      }
      return config;
   };

   const listCities = async (): Promise<PathaoLocation[]> => {
      const cfg = requireConfig();
      const data = await pathaoRequest(
         cfg,
         fetchImpl,
         "/aladdin/api/v1/city-list",
         { method: "GET" },
      );
      return parseLocationList(data, "city_id", "city_name");
   };

   const listZones = async (cityId: number): Promise<PathaoLocation[]> => {
      const cfg = requireConfig();
      const data = await pathaoRequest(
         cfg,
         fetchImpl,
         `/aladdin/api/v1/cities/${encodeURIComponent(String(cityId))}/zone-list`,
         { method: "GET" },
      );
      return parseLocationList(data, "zone_id", "zone_name");
   };

   const listAreas = async (zoneId: number): Promise<PathaoLocation[]> => {
      const cfg = requireConfig();
      const data = await pathaoRequest(
         cfg,
         fetchImpl,
         `/aladdin/api/v1/zones/${encodeURIComponent(String(zoneId))}/area-list`,
         { method: "GET" },
      );
      return parseLocationList(data, "area_id", "area_name");
   };

   const pricePlan = async (input: {
      weightKg: number;
      recipientCityId: number;
      recipientZoneId: number;
   }): Promise<{ finalPrice: number | null; raw: unknown }> => {
      const cfg = requireConfig();
      const data = await pathaoRequest(
         cfg,
         fetchImpl,
         "/aladdin/api/v1/merchant/price-plan",
         {
            method: "POST",
            body: JSON.stringify({
               store_id: Number(cfg.storeId),
               item_type: 2,
               delivery_type: 48,
               item_weight: input.weightKg,
               recipient_city: input.recipientCityId,
               recipient_zone: input.recipientZoneId,
            }),
         },
      );
      const body = dataRecord(data, "price-plan");
      const finalPrice = Number(body.final_price);
      return {
         finalPrice: Number.isFinite(finalPrice) ? finalPrice : null,
         raw: data,
      };
   };

   return {
      id: "pathao",
      capabilities: COURIER_CAPABILITY_DECLARATIONS.pathao,

      async createConsignment(
         input: CreateConsignmentInput,
      ): Promise<CreateConsignmentResult> {
         const cfg = requireConfig();
         const storeId = Number(input.storeId || cfg.storeId);
         const data = await pathaoRequest(
            cfg,
            fetchImpl,
            "/aladdin/api/v1/orders",
            {
               method: "POST",
               body: JSON.stringify({
                  store_id: storeId,
                  merchant_order_id: input.invoice,
                  recipient_name: input.recipientName,
                  recipient_phone: input.recipientPhone,
                  ...(input.alternativePhone
                     ? { recipient_secondary_phone: input.alternativePhone }
                     : {}),
                  recipient_address: input.recipientAddress,
                  // Location IDs only when selected — never null,
                  // so Pathao auto-resolves from the address.
                  ...(input.recipientCityId
                     ? { recipient_city: input.recipientCityId }
                     : {}),
                  ...(input.recipientZoneId
                     ? { recipient_zone: input.recipientZoneId }
                     : {}),
                  ...(input.recipientAreaId
                     ? { recipient_area: input.recipientAreaId }
                     : {}),
                  delivery_type: 48, // Normal Delivery (documented)
                  item_type: 2, // Parcel (documented)
                  ...(input.note
                     ? { special_instruction: input.note }
                     : {}),
                  item_quantity: input.itemQuantity ?? 1,
                  item_weight: input.weightKg ?? 1,
                  ...(input.itemDescription
                     ? { item_description: input.itemDescription }
                     : {}),
                  amount_to_collect: Math.max(
                     0,
                     Math.round(Number(input.codAmount) || 0),
                  ),
               }),
            },
         );
         return { ...parsePathaoCreateResponse(data), raw: data };
      },

      async getStatus(
         consignmentId: string,
      ): Promise<ConsignmentStatusResult> {
         const cfg = requireConfig();
         const data = await pathaoRequest(
            cfg,
            fetchImpl,
            `/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`,
            { method: "GET" },
         );
         return { ...parsePathaoStatusResponse(data), raw: data };
      },

      listCities,
      listZones,
      listAreas,
      pricePlan,

      // Generic capability contracts (Phase 3 Step 1) — thin
      // delegations to the existing Pathao methods above; no
      // endpoint or payload changes.
      async lookupAreas(input: AreaLookupInput) {
         if (input.level === "city") {
            return { level: input.level, locations: await listCities() };
         }
         const parentId = Number(input.parentId);
         if (!Number.isFinite(parentId) || parentId <= 0) {
            throw new CourierError(
               "COURIER_AREA_PARENT_REQUIRED",
               `Pathao ${input.level} lookup requires a parent location id.`,
            );
         }
         const locations =
            input.level === "zone"
               ? await listZones(parentId)
               : await listAreas(parentId);
         return { level: input.level, locations };
      },

      async calculateDeliveryCharge(input: DeliveryChargeInput) {
         if (!input.recipientCityId || !input.recipientZoneId) {
            throw new CourierError(
               "COURIER_CHARGE_INPUT_INCOMPLETE",
               "Pathao delivery-charge quote requires recipient city and zone ids.",
            );
         }
         const { finalPrice, raw } = await pricePlan({
            weightKg: input.weightKg,
            recipientCityId: input.recipientCityId,
            recipientZoneId: input.recipientZoneId,
         });
         return { deliveryCharge: finalPrice, raw };
      },

      // Non-mutating credential check (OAuth token issue);
      // never books a shipment.
      async testConnection() {
         await verifyPathaoCredentials(requireConfig(), fetchImpl);
         return { ok: true as const };
      },

      async listStores(): Promise<unknown> {
         const cfg = requireConfig();
         return pathaoRequest(cfg, fetchImpl, "/aladdin/api/v1/stores", {
            method: "GET",
         });
      },
   };
}

/**
 * Safe credential validation: OAuth password grant against
 * issue-token. Non-mutating (no shipment), token never returned
 * or logged. Note: this validates client/username/password;
 * the store ID is not proven by token issuance.
 */
export async function verifyPathaoCredentials(
   config: PathaoConfig,
   fetchImpl: FetchLike = createSecureCourierFetch("pathao") as unknown as FetchLike,
): Promise<void> {
   await requestToken(config, fetchImpl, {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      username: config.username,
      password: config.password,
      grant_type: "password",
   });
}
