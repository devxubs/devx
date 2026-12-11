/**
 * Taratari Express provider — SERVER-SIDE ONLY.
 *
 * Contract source: official Taratari Express API documentation,
 * https://docs.taratariexpress.com.bd/ (read 2026-12-10).
 *   base  https://taratariexpress.com.bd/api/v1
 *   auth  `Api-Key` + `Secret-Key` headers
 *   GET   /get-area    → { status, data: string[] }
 *   GET   /get-balance → { status, current_balance: string }
 *   GET   /get-shop    → shops[]
 *   POST  /create-parcel-bulk
 *         { parcels: [{ invoice, customer_name, customer_phone,
 *           customer_address, area, cash_collection,
 *           exchange?, shop_id? }] }   (max 100 parcels)
 *         → { status, results: [{ index, status, message,
 *             tracking_id, delivery_charge, cod_charge,
 *             total_delivery_charge, current_payable,
 *             vat_amount, exchange }] }
 *
 * CREATE-ONLY: the official docs document NO tracking/status,
 * cancel, return, webhook, charge-quote, or sandbox endpoints.
 * A single booking is therefore a bulk create with exactly one
 * parcel, and getStatus deliberately throws
 * CourierNotImplementedError — a status is never fabricated.
 * Consequence: a booked Taratari shipment has no status sync and
 * stays active until staff resolve it manually (provider panel /
 * manual order handling). `exchange: true` is sent only for
 * exchange bookings (bookExchangeShipment); shop_id is not
 * sent (no verified input source).
 *
 * It has NEVER been called with real production credentials (no
 * sandbox is documented). Live booking stays switch-gated OFF.
 */
import type { TaratariConfig } from "./config";
import { missingEnvKeys } from "./config";
import type {
   AreaLookupCapableCourierProvider,
   AreaLookupInput,
   AreaLookupResult,
   ConnectionTestCapableCourierProvider,
   CourierProvider,
   CreateConsignmentInput,
   CreateConsignmentResult,
   ConsignmentStatusResult,
} from "./types";
import { COURIER_CAPABILITY_DECLARATIONS } from "./capabilities";
import {
   CourierApiError,
   CourierNotConfiguredError,
   CourierNotImplementedError,
} from "./errors";
import {
   fetchJsonWithTimeout,
   httpErrorKind,
   isRecord,
   providerMessage,
} from "./http";
import { createSecureCourierFetch } from "./outbound";

const REQUEST_TIMEOUT_MS = 15_000;

type FetchLike = typeof fetch;

async function taratariRequest(
   config: TaratariConfig,
   fetchImpl: FetchLike,
   pathSegment: string,
   init: RequestInit,
): Promise<unknown> {
   const { status, ok, data } = await fetchJsonWithTimeout(
      "taratari",
      fetchImpl,
      `${config.baseUrl}${pathSegment}`,
      {
         ...init,
         headers: {
            "Content-Type": "application/json",
            "Api-Key": config.apiKey,
            "Secret-Key": config.secretKey,
            ...(init.headers || {}),
         },
      },
      REQUEST_TIMEOUT_MS,
   );
   if (!ok) {
      const message = providerMessage(data);
      throw new CourierApiError(
         "taratari",
         status,
         `Taratari Express request failed with HTTP ${status}${message ? `: ${message}` : ""}.`,
         httpErrorKind(status),
      );
   }
   return data;
}

function invalidShape(detail: string): CourierApiError {
   return new CourierApiError(
      "taratari",
      200,
      `Taratari Express answered but ${detail} — the contract may have changed (no sandbox is documented for verification).`,
      "invalid_response",
   );
}

function rejected(message: string): CourierApiError {
   // The provider answered with an explicit rejection, so the
   // parcel was definitively NOT created (booking may mark the
   // shipment FAILED and release the lock — never ambiguous).
   return new CourierApiError(
      "taratari",
      200,
      message,
      "provider_rejected",
   );
}

function numericOrNull(value: unknown): number | null {
   if (value === null || value === undefined || value === "") return null;
   const n = Number(value);
   return Number.isFinite(n) ? n : null;
}

export interface TaratariCreateResult {
   consignmentId: string;
   trackingCode: string;
   deliveryCharge: number | null;
   codCharge: number | null;
   totalDeliveryCharge: number | null;
   currentPayable: number | null;
   vatAmount: number | null;
}

/**
 * Pure parser for the documented bulk-create response (one
 * parcel). A per-parcel `status: false` is a definite rejection;
 * a missing/malformed result is invalid_response, which the
 * booking layer treats as ambiguous (the parcel may exist).
 */
export function parseTaratariCreateResponse(
   data: unknown,
): TaratariCreateResult {
   if (!isRecord(data)) throw invalidShape("the response was not an object");
   const results = Array.isArray(data.results) ? data.results : null;
   const first = results && results.length > 0 ? results[0] : null;
   if (!isRecord(first)) {
      // Whole-request rejection with no per-parcel results is
      // still a definite provider answer: nothing was created.
      if (data.status === false) {
         const message = providerMessage(data);
         throw rejected(
            `Taratari Express rejected the parcel${message ? `: ${message}` : ""}.`,
         );
      }
      throw invalidShape("the response carried no results[0] parcel result");
   }
   if (first.status === false) {
      const message = providerMessage(first) ?? providerMessage(data);
      throw rejected(
         `Taratari Express rejected the parcel${message ? `: ${message}` : ""}.`,
      );
   }
   if (first.status !== true) {
      throw invalidShape("results[0] carried no boolean status");
   }
   const rawId = first.tracking_id;
   if (
      (typeof rawId !== "string" && typeof rawId !== "number") ||
      !String(rawId).trim()
   ) {
      throw invalidShape("results[0] carried no tracking_id");
   }
   const id = String(rawId).trim();
   const totalDeliveryCharge = numericOrNull(first.total_delivery_charge);
   const deliveryCharge = numericOrNull(first.delivery_charge);
   return {
      consignmentId: id,
      trackingCode: id,
      // The shipment's delivery fee is the total the provider
      // charges for this parcel when reported.
      deliveryCharge: totalDeliveryCharge ?? deliveryCharge,
      codCharge: numericOrNull(first.cod_charge),
      totalDeliveryCharge,
      currentPayable: numericOrNull(first.current_payable),
      vatAmount: numericOrNull(first.vat_amount),
   };
}

/** Pure parser for GET /get-area → { status, data: string[] }. */
export function parseTaratariAreasResponse(data: unknown): string[] {
   if (!isRecord(data)) throw invalidShape("the response was not an object");
   if (data.status === false) {
      const message = providerMessage(data);
      throw rejected(
         `Taratari Express area lookup failed${message ? `: ${message}` : ""}.`,
      );
   }
   if (!Array.isArray(data.data)) {
      throw invalidShape("the response carried no data area list");
   }
   return data.data
      .filter((area): area is string => typeof area === "string")
      .map((area) => area.trim())
      .filter(Boolean);
}

/** Pure parser for GET /get-balance → { status, current_balance }. */
export function parseTaratariBalanceResponse(data: unknown): number {
   if (!isRecord(data)) throw invalidShape("the response was not an object");
   if (data.status === false) {
      const message = providerMessage(data);
      throw rejected(
         `Taratari Express balance check failed${message ? `: ${message}` : ""}.`,
      );
   }
   const balance = numericOrNull(data.current_balance);
   if (balance === null) {
      throw invalidShape("the response carried no current_balance");
   }
   return balance;
}

export type TaratariProvider = CourierProvider &
   AreaLookupCapableCourierProvider &
   ConnectionTestCapableCourierProvider & {
      listAreas(): Promise<string[]>;
      getBalance(): Promise<number>;
   };

export function createTaratariProvider(
   config: TaratariConfig | null,
   fetchImpl: FetchLike = createSecureCourierFetch(
      "taratari",
   ) as unknown as FetchLike,
): TaratariProvider {
   const requireConfig = (): TaratariConfig => {
      if (!config) {
         throw new CourierNotConfiguredError(
            "taratari",
            missingEnvKeys("taratari"),
         );
      }
      return config;
   };

   const listAreas = async (): Promise<string[]> => {
      const cfg = requireConfig();
      const data = await taratariRequest(cfg, fetchImpl, "/get-area", {
         method: "GET",
      });
      return parseTaratariAreasResponse(data);
   };

   const getBalance = async (): Promise<number> => {
      const cfg = requireConfig();
      const data = await taratariRequest(cfg, fetchImpl, "/get-balance", {
         method: "GET",
      });
      return parseTaratariBalanceResponse(data);
   };

   return {
      id: "taratari",
      capabilities: COURIER_CAPABILITY_DECLARATIONS.taratari,

      async createConsignment(
         input: CreateConsignmentInput,
      ): Promise<CreateConsignmentResult> {
         const cfg = requireConfig();
         // `area` is a documented mandatory parcel field and is
         // a provider area NAME (see /get-area). It must be
         // supplied explicitly by staff — never guessed from the
         // free-text address.
         const area = String(input.recipientArea ?? "").trim();
         if (!area) {
            throw new CourierApiError(
               "taratari",
               null,
               "Taratari Express booking requires the recipient area (a documented /get-area name). Select it explicitly before booking.",
               "provider_rejected",
            );
         }
         const codAmount = Math.max(
            0,
            Math.round(Number(input.codAmount) || 0),
         );
         // Single create = documented bulk create with 1 parcel.
         const data = await taratariRequest(
            cfg,
            fetchImpl,
            "/create-parcel-bulk",
            {
               method: "POST",
               body: JSON.stringify({
                  parcels: [
                     {
                        invoice: input.invoice,
                        customer_name: input.recipientName,
                        customer_phone: input.recipientPhone,
                        customer_address: input.recipientAddress,
                        area,
                        // COD = outstanding due (approved
                        // composition, same as other providers).
                        cash_collection: codAmount,
                        ...(input.exchange ? { exchange: true } : {}),
                     },
                  ],
               }),
            },
         );
         const parsed = parseTaratariCreateResponse(data);
         return {
            consignmentId: parsed.consignmentId,
            trackingCode: parsed.trackingCode,
            deliveryCharge: parsed.deliveryCharge,
            // No status is documented or returned at create —
            // never invent one from the result message.
            providerStatus: null,
            raw: data,
         };
      },

      async getStatus(
         _consignmentId: string,
      ): Promise<ConsignmentStatusResult> {
         // Create-only provider: no tracking/status endpoint is
         // documented. Fail honestly instead of faking a status;
         // the shipment stays active until manual resolution.
         throw new CourierNotImplementedError(
            "taratari",
            "Taratari Express has no documented tracking/status API, so status sync is not available. The shipment stays active until it is resolved manually (check the Taratari Express panel).",
         );
      },

      listAreas,
      getBalance,

      async lookupAreas(
         input: AreaLookupInput,
      ): Promise<AreaLookupResult> {
         // /get-area is a flat documented area-name list — no
         // city/zone hierarchy endpoints exist. Reject other
         // levels before any network call.
         if (input.level !== "area") {
            throw new CourierApiError(
               "taratari",
               null,
               `Taratari Express area lookup supports only the "area" level (documented /get-area); "${input.level}" is not a documented Taratari Express lookup.`,
               "provider_rejected",
            );
         }
         const areas = await listAreas();
         return {
            level: "area",
            // Areas are names, not IDs: the name is the value a
            // booking must send back as `area`.
            locations: areas.map((name) => ({ id: name, name })),
            raw: areas,
         };
      },

      async testConnection() {
         await verifyTaratariCredentials(requireConfig(), fetchImpl);
         return { ok: true as const };
      },
   };
}

/**
 * Safe credential validation: GET /get-balance is a documented
 * non-mutating authenticated endpoint. It creates nothing.
 */
export async function verifyTaratariCredentials(
   config: TaratariConfig,
   fetchImpl: FetchLike = createSecureCourierFetch(
      "taratari",
   ) as unknown as FetchLike,
): Promise<void> {
   const data = await taratariRequest(config, fetchImpl, "/get-balance", {
      method: "GET",
   });
   parseTaratariBalanceResponse(data);
}
