/**
 * eCourier provider (Phase 3 batch) — SERVER-SIDE ONLY.
 *
 * Contract source: official eCourier Merchant API Document
 * (General) v5.5, https://ecourier.com.bd/resources/
 * (PDF re-read 2026-12-10).
 *   base  https://backoffice.ecourier.com.bd/api  (live)
 *         https://staging.ecourier.com.bd/api     (sandbox)
 *   auth  API-KEY / API-SECRET / USER-ID headers on every call
 *   POST  /order-place     → { response_code, message, ID }
 *   POST  /track           → { query_data: [{ status: [[…]], REFID }] }
 *   POST  /track-child     → same shape (child parcels)
 *   POST  /cancel-order    → { success, message } (Initiated only)
 *   POST  /packages        → assigned package list
 *   POST  /city-list, /thana-list, /area-list, /postcode-list,
 *         /branch-list, /area-by-district, /hub-info-by-area
 *   POST  /payment-status  → { success, message: {…} }
 *
 * Documented limits honored here: recipient city/thana/area/
 * address ≤ 40 chars, product_id ≤ 20 chars, recipient mobile
 * exactly 11 digits, cancel comment ≤ 255 chars. package_code
 * is merchant-assigned (from /packages) — never guessed; the
 * configured code is verified against the assigned list during
 * credential validation. product_price is an integer; whether
 * it must include the delivery charge (COD composition) is NOT
 * stated in v5.5 — we send the approved COD amount
 * (round(dueAmount), includes customer delivery charge) and
 * flag this sandbox-unverified. Zero-COD orders are refused:
 * v5.5 says product_price 0 is not allowed for COD and does
 * not define which payment_method a prepaid parcel must use.
 *
 * NOT implemented (absent from v5.5 — blocked, never guessed):
 * webhook (polling/reconcile only), return request, delivery
 * charge calculator (packages carry shipping_charge, but no
 * quote endpoint — deliveryCharge capability stays false).
 *
 * It has NEVER been called with real staging/live credentials.
 * Live booking stays switch-gated OFF.
 */
import { createHash } from "crypto";
import type { EcourierConfig } from "./config";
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

/**
 * eCourier product_id (≤20 chars, documented). The merchantRef
 * is used verbatim when it fits; longer refs (invoice prefix)
 * are derived deterministically as `<head>-<8 hex of sha256>`
 * so distinct refs cannot collide by truncation and retries of
 * the same attempt always send the same product_id (the
 * documented duplicate product_id+mobile error then acts as a
 * definite rejection, never a silent second parcel).
 */
export function ecourierProductId(invoice: string): string {
   const ref = String(invoice || "").trim();
   if (ref.length <= 20) return ref;
   const digest = createHash("sha256").update(ref).digest("hex").slice(0, 8);
   return `${ref.slice(0, 11)}-${digest}`;
}

function ecourierErrorMessage(data: unknown): string | null {
   if (isRecord(data) && Array.isArray(data.errors)) {
      const parts = data.errors.filter(
         (e): e is string => typeof e === "string" && Boolean(e.trim()),
      );
      if (parts.length > 0) {
         // Route through the shared sanitizer.
         return providerMessage({ message: parts.join("; ") });
      }
   }
   return providerMessage(data);
}

async function ecourierRequest(
   config: EcourierConfig,
   fetchImpl: FetchLike,
   pathSegment: string,
   body: Record<string, unknown>,
): Promise<unknown> {
   const { status, ok, data } = await fetchJsonWithTimeout(
      "ecourier",
      fetchImpl,
      `${config.baseUrl}${pathSegment}`,
      {
         method: "POST",
         headers: {
            "Content-Type": "application/json",
            "API-KEY": config.apiKey,
            "API-SECRET": config.apiSecret,
            "USER-ID": config.userId,
         },
         body: JSON.stringify(body),
      },
      REQUEST_TIMEOUT_MS,
   );
   // v5.5 error shapes are inconsistent across endpoints: HTTP
   // status, body response_code, errors[] and success flags all
   // appear. Any of them signalling failure is a failure —
   // never treat an error body as data.
   const bodyCode =
      isRecord(data) && typeof data.response_code === "number"
         ? data.response_code
         : null;
   const hasErrors =
      isRecord(data) &&
      Array.isArray(data.errors) &&
      data.errors.some((e) => typeof e === "string" && e.trim());
   if (!ok || hasErrors || (bodyCode !== null && bodyCode >= 400)) {
      const effectiveStatus = bodyCode ?? status;
      const message = ecourierErrorMessage(data);
      throw new CourierApiError(
         "ecourier",
         effectiveStatus,
         `eCourier request failed with HTTP ${effectiveStatus}${message ? `: ${message}` : ""}.`,
         httpErrorKind(effectiveStatus),
      );
   }
   return data;
}

function invalidShape(detail: string): CourierApiError {
   return new CourierApiError(
      "ecourier",
      200,
      `eCourier answered but ${detail} — the contract may have changed (sandbox verification pending).`,
      "invalid_response",
   );
}

/** Pure parser for the documented place-order response. */
export function parseEcourierCreateResponse(data: unknown): {
   consignmentId: string;
   trackingCode: string;
} {
   if (!isRecord(data)) throw invalidShape("the response was not an object");
   const rawId = data.ID;
   if (
      (typeof rawId !== "string" && typeof rawId !== "number") ||
      !String(rawId).trim()
   ) {
      throw invalidShape("the response carried no ID");
   }
   const id = String(rawId).trim();
   return { consignmentId: id, trackingCode: id };
}

export interface EcourierTrackResult {
   providerStatus: string;
   consignmentId: string | null;
   /** Full documented status history, newest first. */
   history: { status: string; note: string | null; at: string | null }[];
}

/** Pure parser for the documented /track response. */
export function parseEcourierTrackResponse(
   data: unknown,
): EcourierTrackResult {
   if (!isRecord(data)) throw invalidShape("the response was not an object");
   const queryData = data.query_data;
   if (typeof queryData === "string") {
      // Documented: "No Data Found" with response_code 200.
      throw new CourierApiError(
         "ecourier",
         404,
         "eCourier has no parcel for this tracking reference.",
         "provider_rejected",
      );
   }
   if (!Array.isArray(queryData) || queryData.length === 0 || !isRecord(queryData[0])) {
      throw invalidShape("the response carried no query_data parcel");
   }
   const parcel = queryData[0];
   const rawHistory = Array.isArray(parcel.status) ? parcel.status : [];
   const history = rawHistory
      .filter((entry): entry is unknown[] => Array.isArray(entry))
      .map((entry) => ({
         status: String(entry[0] ?? "").trim(),
         note: typeof entry[1] === "string" && entry[1].trim() ? entry[1] : null,
         at: typeof entry[2] === "string" && entry[2].trim() ? entry[2] : null,
      }))
      .filter((entry) => entry.status);
   if (history.length === 0) {
      throw invalidShape("the parcel carried no status history");
   }
   return {
      providerStatus: history[0].status,
      consignmentId:
         typeof parcel.REFID === "string" && parcel.REFID.trim()
            ? parcel.REFID.trim()
            : null,
      history,
   };
}

export interface EcourierPackage {
   packageName: string;
   packageCode: string;
   shippingCharge: number | null;
   weight: string | null;
   deliveryTime: string | null;
   coverage: string | null;
}

export function parseEcourierPackagesResponse(
   data: unknown,
): EcourierPackage[] {
   if (!Array.isArray(data)) {
      throw invalidShape("the response was not a package array");
   }
   return data
      .filter(isRecord)
      .map((pkg) => ({
         packageName: String(pkg.package_name ?? ""),
         packageCode: String(pkg.package_code ?? ""),
         shippingCharge:
            pkg.shipping_charge == null
               ? null
               : Number.isFinite(Number(pkg.shipping_charge))
                 ? Number(pkg.shipping_charge)
                 : null,
         weight: typeof pkg.weight === "string" ? pkg.weight : null,
         deliveryTime:
            typeof pkg.delivery_time === "string" ? pkg.delivery_time : null,
         coverage: typeof pkg.coverage === "string" ? pkg.coverage : null,
      }))
      .filter((pkg) => pkg.packageCode);
}

export interface EcourierLocation {
   name: string;
   value: string;
}

/** Parses the documented {name, value} list shapes (bare array
 * for /city-list, {success, message:[…]} for the rest). */
export function parseEcourierLocationList(data: unknown): EcourierLocation[] {
   const list = Array.isArray(data)
      ? data
      : isRecord(data) && Array.isArray(data.message)
        ? data.message
        : isRecord(data) && Array.isArray(data.data)
          ? data.data
          : null;
   if (!list) throw invalidShape("the response carried no location list");
   return list
      .filter(isRecord)
      .map((entry) => ({
         name: String(entry.name ?? ""),
         value: String(entry.value ?? entry.name ?? ""),
      }))
      .filter((entry) => entry.name && entry.value);
}

function rejected(message: string): CourierApiError {
   return new CourierApiError("ecourier", null, message, "provider_rejected");
}

function requireField(value: string | undefined, label: string, max: number): string {
   const trimmed = String(value ?? "").trim();
   if (!trimmed) throw rejected(`eCourier ${label} is required.`);
   if (trimmed.length > max) {
      throw rejected(
         `eCourier ${label} is ${trimmed.length} characters; the documented limit is ${max}. Shorten it before booking.`,
      );
   }
   return trimmed;
}

export type EcourierProvider = CourierProvider &
   CancelCapableCourierProvider &
   AreaLookupCapableCourierProvider &
   ConnectionTestCapableCourierProvider & {
      listPackages(): Promise<EcourierPackage[]>;
      listCities(): Promise<EcourierLocation[]>;
      listThanas(city: string): Promise<EcourierLocation[]>;
      listAreasByPostcode(postcode: string): Promise<EcourierLocation[]>;
      listPostcodes(city: string, thana: string): Promise<EcourierLocation[]>;
      listBranches(): Promise<EcourierLocation[]>;
      listAreasByDistrict(district: string): Promise<unknown>;
      hubInfoByArea(area: string): Promise<unknown>;
      trackChild(consignmentId: string): Promise<EcourierTrackResult>;
      /** Lookup by our product_id — used for ambiguous-booking
       * reconciliation (documented /track product_id form). */
      getStatusByProductId(productId: string): Promise<EcourierTrackResult>;
      paymentStatus(consignmentId: string): Promise<unknown>;
   };

export function createEcourierProvider(
   config: EcourierConfig | null,
   fetchImpl: FetchLike = createSecureCourierFetch(
      "ecourier",
   ) as unknown as FetchLike,
): EcourierProvider {
   const requireConfig = (): EcourierConfig => {
      if (!config) {
         throw new CourierNotConfiguredError(
            "ecourier",
            missingEnvKeys("ecourier"),
         );
      }
      return config;
   };

   const listPackages = async (): Promise<EcourierPackage[]> => {
      const cfg = requireConfig();
      const data = await ecourierRequest(cfg, fetchImpl, "/packages", {});
      return parseEcourierPackagesResponse(data);
   };

   const track = async (
      pathSegment: string,
      body: Record<string, unknown>,
   ): Promise<EcourierTrackResult> => {
      const cfg = requireConfig();
      const data = await ecourierRequest(cfg, fetchImpl, pathSegment, body);
      return parseEcourierTrackResponse(data);
   };

   const listCities = async (): Promise<EcourierLocation[]> => {
      const cfg = requireConfig();
      return parseEcourierLocationList(
         await ecourierRequest(cfg, fetchImpl, "/city-list", {}),
      );
   };
   const listThanas = async (city: string): Promise<EcourierLocation[]> => {
      const cfg = requireConfig();
      return parseEcourierLocationList(
         await ecourierRequest(cfg, fetchImpl, "/thana-list", {
            city: requireField(city, "city", 40),
         }),
      );
   };
   const listAreasByDistrict = async (district: string): Promise<unknown> => {
      const cfg = requireConfig();
      return ecourierRequest(cfg, fetchImpl, "/area-by-district", {
         district: requireField(district, "district", 40),
      });
   };

   return {
      id: "ecourier",
      capabilities: COURIER_CAPABILITY_DECLARATIONS.ecourier,

      async createConsignment(
         input: CreateConsignmentInput,
      ): Promise<CreateConsignmentResult> {
         const cfg = requireConfig();
         const codAmount = Math.max(0, Math.round(Number(input.codAmount) || 0));
         if (codAmount <= 0) {
            throw rejected(
               "eCourier booking requires a COD amount above 0 — v5.5 does not allow product_price 0 for COD and does not define the prepaid payment_method. Book prepaid orders manually until eCourier confirms.",
            );
         }
         const phone = String(input.recipientPhone || "").replace(/[\s-]/g, "");
         if (!/^01\d{9}$/.test(phone)) {
            throw rejected(
               "eCourier recipient mobile must be exactly 11 digits (01XXXXXXXXX).",
            );
         }
         const packageCode = requireField(
            input.packageCode ?? cfg.packageCode,
            "package_code",
            40,
         );
         const data = await ecourierRequest(cfg, fetchImpl, "/order-place", {
            recipient_name: requireField(input.recipientName, "recipient_name", 250),
            recipient_mobile: phone,
            recipient_city: requireField(input.recipientCity, "recipient_city", 40),
            recipient_thana: requireField(input.recipientThana, "recipient_thana", 40),
            recipient_area: requireField(input.recipientArea, "recipient_area", 40),
            recipient_address: requireField(input.recipientAddress, "recipient_address", 40),
            package_code: packageCode,
            // Integer BDT. COD composition vs delivery charge is
            // not stated in v5.5 — approved COD amount sent as-is.
            product_price: codAmount,
            payment_method: "COD",
            recipient_zip: requireField(input.recipientZip, "recipient_zip", 20),
            parcel_type: "BOX",
            product_id: ecourierProductId(input.invoice),
            ...(input.note?.trim()
               ? { comments: input.note.trim().slice(0, 255) }
               : {}),
            ...(input.itemQuantity && input.itemQuantity > 0
               ? { number_of_item: Math.round(input.itemQuantity) }
               : {}),
            ...(input.itemDescription?.trim()
               ? {
                    special_instruction: input.itemDescription
                       .trim()
                       .slice(0, 255),
                 }
               : {}),
         });
         const parsed = parseEcourierCreateResponse(data);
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
         const result = await track("/track", { ecr: consignmentId });
         return { providerStatus: result.providerStatus, raw: result };
      },

      async trackChild(consignmentId: string) {
         return track("/track-child", { ecr: consignmentId });
      },

      async getStatusByProductId(productId: string) {
         return track("/track", { product_id: productId });
      },

      async cancelShipment(
         input: CancelShipmentInput,
      ): Promise<CancelShipmentResult> {
         const cfg = requireConfig();
         // v5.5: cancel only while "Initiated API"/"Initiated";
         // comment is mandatory (≤255). The provider decides —
         // only its success confirmation moves state.
         const comment = (input.reason?.trim() || "Cancelled by merchant").slice(0, 255);
         const data = await ecourierRequest(cfg, fetchImpl, "/cancel-order", {
            tracking: input.consignmentId,
            comment,
         });
         const success =
            isRecord(data) && (data.success === true || data.success === "true");
         if (!success) {
            const message = ecourierErrorMessage(data);
            throw new CourierApiError(
               "ecourier",
               200,
               `eCourier did not confirm the cancellation${message ? `: ${message}` : ""}. Cancellation is only possible while the parcel is Initiated.`,
               "provider_rejected",
            );
         }
         return {
            consignmentId: input.consignmentId,
            providerStatus: "Cancelled",
            raw: data,
         };
      },

      listPackages,

      listCities,

      listThanas,

      async listAreasByPostcode(postcode: string) {
         const cfg = requireConfig();
         return parseEcourierLocationList(
            await ecourierRequest(cfg, fetchImpl, "/area-list", {
               postcode: requireField(postcode, "postcode", 20),
            }),
         );
      },

      async listPostcodes(city: string, thana: string) {
         const cfg = requireConfig();
         return parseEcourierLocationList(
            await ecourierRequest(cfg, fetchImpl, "/postcode-list", {
               city: requireField(city, "city", 40),
               thana: requireField(thana, "thana", 40),
            }),
         );
      },

      async listBranches() {
         const cfg = requireConfig();
         return parseEcourierLocationList(
            await ecourierRequest(cfg, fetchImpl, "/branch-list", {}),
         );
      },

      listAreasByDistrict,

      async hubInfoByArea(area: string) {
         const cfg = requireConfig();
         return ecourierRequest(cfg, fetchImpl, "/hub-info-by-area", {
            area: requireField(area, "area", 40),
         });
      },

      async lookupAreas(
         input: AreaLookupInput,
      ): Promise<AreaLookupResult> {
         // eCourier locations are name strings, not IDs:
         // city → /city-list; zone → thanas of a city
         // (parentId = city name); area → areas of a district
         // (parentId = district name). Reject missing parents
         // before any network call instead of guessing.
         if (input.level === "city") {
            const cities = await listCities();
            return {
               level: "city",
               locations: cities.map((c) => ({ id: c.value, name: c.name })),
               raw: cities,
            };
         }
         const parent = String(input.parentId ?? "").trim();
         if (!parent) {
            throw rejected(
               `eCourier ${input.level} lookup requires the parent ${input.level === "zone" ? "city" : "district"} name.`,
            );
         }
         if (input.level === "zone") {
            const thanas = await listThanas(parent);
            return {
               level: "zone",
               locations: thanas.map((t) => ({ id: t.value, name: t.name })),
               raw: thanas,
            };
         }
         const data = await listAreasByDistrict(parent);
         const areas = parseEcourierLocationList(data);
         return {
            level: "area",
            locations: areas.map((a) => ({ id: a.value, name: a.name })),
            raw: data,
         };
      },

      async paymentStatus(consignmentId: string) {
         const cfg = requireConfig();
         return ecourierRequest(cfg, fetchImpl, "/payment-status", {
            tracking: consignmentId,
         });
      },

      async testConnection() {
         await verifyEcourierCredentials(requireConfig(), fetchImpl);
         return { ok: true as const };
      },
   };
}

/**
 * Safe credential validation: POST /packages is a documented
 * non-mutating authenticated endpoint. It also verifies the
 * configured package_code is actually assigned to this merchant
 * — eligibility is never guessed.
 */
export async function verifyEcourierCredentials(
   config: EcourierConfig,
   fetchImpl: FetchLike = createSecureCourierFetch(
      "ecourier",
   ) as unknown as FetchLike,
): Promise<void> {
   const data = await ecourierRequest(config, fetchImpl, "/packages", {});
   const packages = parseEcourierPackagesResponse(data);
   if (
      config.packageCode &&
      !packages.some((pkg) => pkg.packageCode === config.packageCode)
   ) {
      throw new CourierApiError(
         "ecourier",
         400,
         `eCourier package_code "${config.packageCode}" is not in the assigned package list for these credentials. Use a code from the merchant's assigned packages.`,
         "provider_rejected",
      );
   }
}
