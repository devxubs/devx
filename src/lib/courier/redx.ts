/**
 * REDX provider (Phase 3, Step 2) — SERVER-SIDE ONLY.
 *
 * Contract source: official REDX OpenAPI documentation,
 * https://redx.com.bd/developer-api/ (re-read 2026-12-10).
 *   base  https://openapi.redx.com.bd/v1.0.0-beta   (production)
 *         https://sandbox.redx.com.bd/v1.0.0-beta   (sandbox)
 *   auth  `API-ACCESS-TOKEN: Bearer <jwt>` header
 *   POST  /parcel                     → { tracking_id }
 *   GET   /parcel/info/{tracking_id}  → { parcel: { status, … } }
 *   GET   /parcel/track/{tracking_id} → { tracking: [...] }
 *   PATCH /parcels  status=cancelled  → { success, message }
 *   GET   /areas[?post_code=|?district_name=]
 *   GET   /pickup/stores, GET /pickup/store/info/{id}
 *   GET   /charge/charge_calculator?… → { deliveryCharge, codCharge }
 *
 * Documented units: parcel_weight / weight are GRAMS (parcel
 * info + charge calculator both state grams). The create-parcel
 * table says only "appropriate units (e.g. kg, g)" — grams is
 * the only unit the docs actually pin down, so kg inputs are
 * converted ×1000 and this remains sandbox-unverified.
 *
 * NOT implemented (undocumented — blocked, never guessed):
 * return/reverse flow (`type` values are not enumerated),
 * token acquisition/rotation, duplicate merchant_invoice_id
 * behavior, rate limits. Booking ambiguity therefore reuses
 * the generic never-blind-retry protection.
 *
 * It has NEVER been called with real sandbox/production
 * credentials. Live booking stays switch-gated OFF.
 */
import type { RedxConfig } from "./config";
import { missingEnvKeys } from "./config";
import type {
   AreaLookupCapableCourierProvider,
   AreaLookupInput,
   AreaLookupResult,
   CancelCapableCourierProvider,
   CancelShipmentInput,
   CancelShipmentResult,
   ConnectionTestCapableCourierProvider,
   CourierProvider,
   CreateConsignmentInput,
   CreateConsignmentResult,
   ConsignmentStatusResult,
   DeliveryChargeCapableCourierProvider,
   DeliveryChargeInput,
   DeliveryChargeResult,
} from "./types";
import { COURIER_CAPABILITY_DECLARATIONS } from "./capabilities";
import { CourierApiError, CourierNotConfiguredError } from "./errors";
import {
   fetchJsonWithTimeout,
   httpErrorKind,
   isRecord,
   providerMessage,
} from "./http";
import { createSecureCourierFetch } from "./outbound";

const REQUEST_TIMEOUT_MS = 15_000;

type FetchLike = typeof fetch;

async function redxRequest(
   config: RedxConfig,
   fetchImpl: FetchLike,
   pathSegment: string,
   init: RequestInit,
): Promise<unknown> {
   const { status, ok, data } = await fetchJsonWithTimeout(
      "redx",
      fetchImpl,
      `${config.baseUrl}${pathSegment}`,
      {
         ...init,
         headers: {
            "Content-Type": "application/json",
            "API-ACCESS-TOKEN": `Bearer ${config.accessToken}`,
            ...(init.headers || {}),
         },
      },
      REQUEST_TIMEOUT_MS,
   );
   if (!ok) {
      const message = providerMessage(data);
      throw new CourierApiError(
         "redx",
         status,
         `REDX request failed with HTTP ${status}${message ? `: ${message}` : ""}.`,
         httpErrorKind(status),
      );
   }
   return data;
}

function invalidShape(detail: string): CourierApiError {
   return new CourierApiError(
      "redx",
      200,
      `REDX answered but ${detail} — the contract may have changed (sandbox verification pending).`,
      "invalid_response",
   );
}

/** Pure parser for the documented create-parcel response. */
export function parseRedxCreateResponse(data: unknown): {
   consignmentId: string;
   trackingCode: string;
} {
   if (!isRecord(data)) throw invalidShape("the response was not an object");
   const rawId = data.tracking_id;
   if (
      (typeof rawId !== "string" && typeof rawId !== "number") ||
      !String(rawId).trim()
   ) {
      throw invalidShape("the response carried no tracking_id");
   }
   const id = String(rawId).trim();
   return { consignmentId: id, trackingCode: id };
}

/** Pure parser for the documented parcel-info response. */
export function parseRedxStatusResponse(data: unknown): {
   providerStatus: string;
   deliveryCharge: number | null;
} {
   if (!isRecord(data) || !isRecord(data.parcel)) {
      throw invalidShape("the response carried no parcel object");
   }
   const status = data.parcel.status;
   if (typeof status !== "string" || !status.trim()) {
      throw invalidShape("the parcel carried no status");
   }
   const charge = Number(data.parcel.charge);
   return {
      providerStatus: status.trim(),
      deliveryCharge: Number.isFinite(charge) ? charge : null,
   };
}

export interface RedxArea {
   id: number;
   name: string;
   postCode: number | null;
   divisionName: string | null;
   zoneId: number | null;
}

export function parseRedxAreasResponse(data: unknown): RedxArea[] {
   if (!isRecord(data) || !Array.isArray(data.areas)) {
      throw invalidShape("the response carried no areas array");
   }
   return data.areas
      .filter(isRecord)
      .map((area) => ({
         id: Number(area.id),
         name: String(area.name ?? ""),
         postCode:
            area.post_code == null ? null : Number(area.post_code),
         divisionName:
            typeof area.division_name === "string"
               ? area.division_name
               : null,
         zoneId: area.zone_id == null ? null : Number(area.zone_id),
      }))
      .filter((area) => Number.isInteger(area.id) && area.name);
}

export interface RedxPickupStore {
   id: number;
   name: string;
   address: string | null;
   areaName: string | null;
   areaId: number | null;
   phone: string | null;
}

function parsePickupStore(raw: Record<string, any>): RedxPickupStore {
   return {
      id: Number(raw.id),
      name: String(raw.name ?? ""),
      address: typeof raw.address === "string" ? raw.address : null,
      areaName: typeof raw.area_name === "string" ? raw.area_name : null,
      areaId: raw.area_id == null ? null : Number(raw.area_id),
      phone: typeof raw.phone === "string" ? raw.phone : null,
   };
}

export function parseRedxPickupStoresResponse(
   data: unknown,
): RedxPickupStore[] {
   if (!isRecord(data) || !Array.isArray(data.pickup_stores)) {
      throw invalidShape("the response carried no pickup_stores array");
   }
   return data.pickup_stores
      .filter(isRecord)
      .map(parsePickupStore)
      .filter((store) => Number.isInteger(store.id) && store.name);
}

export function parseRedxChargeResponse(data: unknown): {
   deliveryCharge: number | null;
   codCharge: number | null;
} {
   if (!isRecord(data)) throw invalidShape("the response was not an object");
   const delivery = Number(data.deliveryCharge);
   const cod = Number(data.codCharge);
   if (!Number.isFinite(delivery)) {
      throw invalidShape("the response carried no deliveryCharge");
   }
   return {
      deliveryCharge: delivery,
      codCharge: Number.isFinite(cod) ? cod : null,
   };
}

function requirePositiveId(value: unknown, label: string): number {
   const n = Number(value);
   if (!Number.isInteger(n) || n <= 0) {
      throw new CourierApiError(
         "redx",
         null,
         `REDX ${label} is required and must be a positive integer ID.`,
         "provider_rejected",
      );
   }
   return n;
}

export type RedxProvider = CourierProvider &
   CancelCapableCourierProvider &
   AreaLookupCapableCourierProvider &
   DeliveryChargeCapableCourierProvider &
   ConnectionTestCapableCourierProvider & {
      listAreas(filter?: {
         postCode?: number;
         districtName?: string;
      }): Promise<RedxArea[]>;
      listPickupStores(): Promise<RedxPickupStore[]>;
      getPickupStore(id: number): Promise<RedxPickupStore>;
      trackParcel(trackingId: string): Promise<unknown>;
   };

export function createRedxProvider(
   config: RedxConfig | null,
   fetchImpl: FetchLike = createSecureCourierFetch(
      "redx",
   ) as unknown as FetchLike,
): RedxProvider {
   const requireConfig = (): RedxConfig => {
      if (!config) {
         throw new CourierNotConfiguredError("redx", missingEnvKeys("redx"));
      }
      return config;
   };

   const listAreas = async (filter?: {
      postCode?: number;
      districtName?: string;
   }): Promise<RedxArea[]> => {
      const cfg = requireConfig();
      const query = filter?.postCode
         ? `?post_code=${requirePositiveId(filter.postCode, "post_code")}`
         : filter?.districtName?.trim()
           ? `?district_name=${encodeURIComponent(filter.districtName.trim())}`
           : "";
      const data = await redxRequest(cfg, fetchImpl, `/areas${query}`, {
         method: "GET",
      });
      return parseRedxAreasResponse(data);
   };

   return {
      id: "redx",
      capabilities: COURIER_CAPABILITY_DECLARATIONS.redx,

      async createConsignment(
         input: CreateConsignmentInput,
      ): Promise<CreateConsignmentResult> {
         const cfg = requireConfig();
         const weightKg =
            input.weightKg === undefined || input.weightKg === null
               ? 1
               : Number(input.weightKg);
         if (!Number.isFinite(weightKg) || weightKg <= 0) {
            throw new CourierApiError(
               "redx",
               null,
               "REDX parcel weight must be a positive number of kilograms.",
               "provider_rejected",
            );
         }
         const codAmount = Math.max(0, Math.round(Number(input.codAmount) || 0));
         const pickupStoreId =
            input.storeId !== undefined && String(input.storeId).trim()
               ? requirePositiveId(input.storeId, "pickup_store_id")
               : undefined;
         const data = await redxRequest(cfg, fetchImpl, "/parcel", {
            method: "POST",
            body: JSON.stringify({
               customer_name: input.recipientName,
               customer_phone: input.recipientPhone,
               ...(input.recipientAreaId
                  ? { delivery_area_id: input.recipientAreaId }
                  : {}),
               customer_address: input.recipientAddress,
               merchant_invoice_id: input.invoice,
               // Documented as string; COD = outstanding due
               // (approved composition, same as other providers).
               cash_collection_amount: String(codAmount),
               // Grams — the unit the docs pin down (parcel info
               // + charge calculator).
               parcel_weight: Math.round(weightKg * 1000),
               ...(input.note ? { instruction: input.note } : {}),
               // Declared value for compensation; the order's
               // collectible amount is the only value we hold.
               value: String(codAmount),
               ...(pickupStoreId ? { pickup_store_id: pickupStoreId } : {}),
               ...(input.itemDescription
                  ? {
                       parcel_details_json: [
                          {
                             name: input.itemDescription.slice(0, 200),
                             category: "general",
                             value: codAmount,
                          },
                       ],
                    }
                  : {}),
            }),
         });
         const parsed = parseRedxCreateResponse(data);
         return {
            ...parsed,
            deliveryCharge: null, // not returned at create
            providerStatus: null, // not returned at create
            raw: data,
         };
      },

      async getStatus(
         consignmentId: string,
      ): Promise<ConsignmentStatusResult> {
         const cfg = requireConfig();
         const data = await redxRequest(
            cfg,
            fetchImpl,
            `/parcel/info/${encodeURIComponent(consignmentId)}`,
            { method: "GET" },
         );
         const parsed = parseRedxStatusResponse(data);
         return { providerStatus: parsed.providerStatus, raw: data };
      },

      async trackParcel(trackingId: string): Promise<unknown> {
         const cfg = requireConfig();
         return redxRequest(
            cfg,
            fetchImpl,
            `/parcel/track/${encodeURIComponent(trackingId)}`,
            { method: "GET" },
         );
      },

      async cancelShipment(
         input: CancelShipmentInput,
      ): Promise<CancelShipmentResult> {
         const cfg = requireConfig();
         const data = await redxRequest(cfg, fetchImpl, "/parcels", {
            method: "PATCH",
            body: JSON.stringify({
               entity_type: "parcel-tracking-id",
               entity_id: input.consignmentId,
               update_details: {
                  property_name: "status",
                  new_value: "cancelled",
                  ...(input.reason ? { reason: input.reason } : {}),
               },
            }),
         });
         if (!isRecord(data) || data.success !== true) {
            const message = providerMessage(data);
            throw new CourierApiError(
               "redx",
               200,
               `REDX did not confirm the cancellation${message ? `: ${message}` : ""}.`,
               "provider_rejected",
            );
         }
         return {
            consignmentId: input.consignmentId,
            providerStatus: "cancelled",
            raw: data,
         };
      },

      listAreas,

      async lookupAreas(
         input: AreaLookupInput,
      ): Promise<AreaLookupResult> {
         // REDX documents a flat area list (optionally filtered
         // by post code / district) — no city/zone hierarchy
         // endpoints. Reject other levels before any network
         // call instead of faking a hierarchy.
         if (input.level !== "area") {
            throw new CourierApiError(
               "redx",
               null,
               `REDX area lookup supports only the "area" level (documented /areas); "${input.level}" is not a documented REDX lookup.`,
               "provider_rejected",
            );
         }
         const areas = await listAreas();
         return {
            level: "area",
            locations: areas.map((area) => ({
               id: area.id,
               name: area.name,
            })),
            raw: areas,
         };
      },

      async listPickupStores(): Promise<RedxPickupStore[]> {
         const cfg = requireConfig();
         const data = await redxRequest(cfg, fetchImpl, "/pickup/stores", {
            method: "GET",
         });
         return parseRedxPickupStoresResponse(data);
      },

      async getPickupStore(id: number): Promise<RedxPickupStore> {
         const cfg = requireConfig();
         const storeId = requirePositiveId(id, "pickup_store_id");
         const data = await redxRequest(
            cfg,
            fetchImpl,
            `/pickup/store/info/${storeId}`,
            { method: "GET" },
         );
         if (!isRecord(data) || !isRecord(data.pickup_store)) {
            throw invalidShape("the response carried no pickup_store object");
         }
         return parsePickupStore(data.pickup_store);
      },

      async calculateDeliveryCharge(
         input: DeliveryChargeInput,
      ): Promise<DeliveryChargeResult> {
         const cfg = requireConfig();
         // Documented contract requires all four parameters;
         // reject incomplete input before any network call.
         const deliveryAreaId = requirePositiveId(
            input.recipientAreaId,
            "delivery_area_id",
         );
         const pickupAreaId = requirePositiveId(
            input.pickupAreaId,
            "pickup_area_id",
         );
         const weightKg = Number(input.weightKg);
         if (!Number.isFinite(weightKg) || weightKg <= 0) {
            throw new CourierApiError(
               "redx",
               null,
               "REDX charge calculation requires a positive parcel weight.",
               "provider_rejected",
            );
         }
         const codAmount = Math.max(
            0,
            Math.round(Number(input.codAmount) || 0),
         );
         const query =
            `?delivery_area_id=${deliveryAreaId}` +
            `&pickup_area_id=${pickupAreaId}` +
            `&cash_collection_amount=${codAmount}` +
            `&weight=${Math.round(weightKg * 1000)}`; // grams, documented
         const data = await redxRequest(
            cfg,
            fetchImpl,
            `/charge/charge_calculator${query}`,
            { method: "GET" },
         );
         const parsed = parseRedxChargeResponse(data);
         return { deliveryCharge: parsed.deliveryCharge, raw: data };
      },

      async testConnection() {
         await verifyRedxCredentials(requireConfig(), fetchImpl);
         return { ok: true as const };
      },
   };
}

/**
 * Safe credential validation: GET /areas is a documented
 * non-mutating authenticated endpoint. It creates nothing.
 */
export async function verifyRedxCredentials(
   config: RedxConfig,
   fetchImpl: FetchLike = createSecureCourierFetch(
      "redx",
   ) as unknown as FetchLike,
): Promise<void> {
   const data = await redxRequest(config, fetchImpl, "/areas", {
      method: "GET",
   });
   parseRedxAreasResponse(data);
}
