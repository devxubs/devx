/**
 * Steadfast provider (Phase 4, D5) — SERVER-SIDE ONLY.
 *
 * ⚠ UNVERIFIED CONTRACT: Steadfast publishes no official developer
 * portal. This client is written against "API Documentation V1"
 * (a published document, closest-to-official source; researched
 * 2026-11-20 — see DEVX_POS_PHASE4_SCHEMA_PROPOSAL.md §4.2):
 *   base  https://portal.packzy.com/api/v1
 *   auth  static `Api-Key` + `Secret-Key` headers
 *   POST  /create_order          → consignment { consignment_id, tracking_code }
 *   GET   /status_by_cid/{id}    → { delivery_status, ... }
 * It has NEVER been called against a live merchant account. Before
 * enabling booking in production, confirm the base URL, response
 * shapes and rate limits from the merchant panel (D5).
 *
 * Safety: constructed with a null config (provider not configured)
 * every method throws CourierNotConfiguredError BEFORE any network
 * call. This module is not wired into any route or UI yet — booking
 * activates only when credentials exist AND the owner enables it.
 */
import type { SteadfastConfig } from "./config";
import { missingEnvKeys } from "./config";
import type {
   ConnectionTestCapableCourierProvider,
   CourierProvider,
   CreateConsignmentInput,
   CreateConsignmentResult,
   ConsignmentStatusResult,
   ReturnCapableCourierProvider,
   ReturnRequestInput,
   ReturnRequestResult,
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

async function steadfastRequest(
   config: SteadfastConfig,
   fetchImpl: FetchLike,
   pathSegment: string,
   init: RequestInit,
): Promise<unknown> {
   const { status, ok, data } = await fetchJsonWithTimeout(
      "steadfast",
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
         "steadfast",
         status,
         `Steadfast request failed with HTTP ${status}${message ? `: ${message}` : ""}.`,
         httpErrorKind(status),
      );
   }
   return data;
}

function bodyStatus(data: Record<string, any>): number | null {
   const status = Number(data.status);
   return Number.isFinite(status) && data.status !== undefined
      ? status
      : null;
}

function assertNoBodyRejection(data: unknown): Record<string, any> {
   if (!isRecord(data)) {
      throw new CourierApiError(
         "steadfast",
         200,
         "Steadfast returned an invalid response shape — the contract may have changed (D5 verification pending).",
         "invalid_response",
      );
   }
   const status = bodyStatus(data);
   if (status !== null && (status < 200 || status >= 300)) {
      const message = providerMessage(data);
      throw new CourierApiError(
         "steadfast",
         status,
         `Steadfast rejected the request${message ? `: ${message}` : ""}.`,
         "provider_rejected",
      );
   }
   return data;
}

/** Pure parser for the researched create_order response shape. */
export function parseSteadfastCreateResponse(data: unknown): {
   consignmentId: string;
   trackingCode: string;
} {
   const body = assertNoBodyRejection(data);
   const consignment = body.consignment;
   if (!isRecord(consignment)) {
      throw new CourierApiError(
         "steadfast",
         200,
         "Steadfast answered but the response carried no consignment object — the contract may have changed (D5 verification pending).",
         "invalid_response",
      );
   }
   const rawId = consignment.consignment_id;
   if (
      (typeof rawId !== "string" && typeof rawId !== "number") ||
      !String(rawId).trim()
   ) {
      throw new CourierApiError(
         "steadfast",
         200,
         "Steadfast answered but the response carried no consignment_id — the contract may have changed (D5 verification pending).",
         "invalid_response",
      );
   }
   const rawTracking = consignment.tracking_code;
   if (
      rawTracking !== undefined &&
      rawTracking !== null &&
      typeof rawTracking !== "string" &&
      typeof rawTracking !== "number"
   ) {
      throw new CourierApiError(
         "steadfast",
         200,
         "Steadfast returned an invalid tracking_code — the contract may have changed (D5 verification pending).",
         "invalid_response",
      );
   }
   return {
      consignmentId: String(rawId),
      trackingCode: rawTracking == null ? "" : String(rawTracking),
   };
}

/** Pure parser for the researched status_by_cid response shape. */
export function parseSteadfastStatusResponse(data: unknown): {
   providerStatus: string;
} {
   const body = assertNoBodyRejection(data);
   const status = body.delivery_status;
   if (typeof status !== "string" || !status.trim()) {
      throw new CourierApiError(
         "steadfast",
         200,
         "Steadfast status response carried no delivery_status — the contract may have changed (D5 verification pending).",
         "invalid_response",
      );
   }
   return { providerStatus: status };
}

/** Pure parser for the documented return-request response shape. */
export function parseSteadfastReturnRequestResponse(
   data: unknown,
): ReturnRequestResult {
   const body = assertNoBodyRejection(data);
   const rawId = body.id;
   if (
      (typeof rawId !== "string" && typeof rawId !== "number") ||
      !String(rawId).trim()
   ) {
      throw new CourierApiError(
         "steadfast",
         200,
         "Steadfast return-request response carried no id — the contract may have changed (D5 verification pending).",
         "invalid_response",
      );
   }
   return {
      returnRequestId: String(rawId),
      requestStatus:
         typeof body.status === "string" ? body.status : "pending",
      raw: data,
   };
}

export function createSteadfastProvider(
   config: SteadfastConfig | null,
   // Default transport is the Phase 2 secure outbound module
   // (trusted-host allowlist + DNS validation + connection
   // pinning, no redirects). Tests inject their own stub.
   fetchImpl: FetchLike = createSecureCourierFetch("steadfast") as unknown as FetchLike,
): CourierProvider &
   ReturnCapableCourierProvider &
   ConnectionTestCapableCourierProvider & {
      getStatusByInvoice(invoice: string): Promise<ConsignmentStatusResult>;
      getReturnStatus(consignmentId: string): Promise<ConsignmentStatusResult>;
      createReturnRequest(input: {
         consignmentId: string;
         reason: string;
      }): Promise<ReturnRequestResult>;
      getReturnRequest(id: string): Promise<ReturnRequestResult>;
   } {
   const requireConfig = (): SteadfastConfig => {
      if (!config) {
         throw new CourierNotConfiguredError(
            "steadfast",
            missingEnvKeys("steadfast"),
         );
      }
      return config;
   };

   // Return REQUEST only — Steadfast has no cancel endpoint.
   // The provider decides; this never marks anything cancelled.
   const createReturnRequest = async (
      input: ReturnRequestInput,
   ): Promise<ReturnRequestResult> => {
      const cfg = requireConfig();
      const data = await steadfastRequest(cfg, fetchImpl, "/return-request/store", {
         method: "POST",
         body: JSON.stringify({
            identifier: input.consignmentId,
            identifier_type: "consignment_id",
            reason: input.reason,
         }),
      });
      return parseSteadfastReturnRequestResponse(data);
   };

   return {
      id: "steadfast",
      capabilities: COURIER_CAPABILITY_DECLARATIONS.steadfast,

      async createConsignment(
         input: CreateConsignmentInput,
      ): Promise<CreateConsignmentResult> {
         const cfg = requireConfig();
         const data = await steadfastRequest(cfg, fetchImpl, "/create_order", {
            method: "POST",
            body: JSON.stringify({
               invoice: input.invoice,
               recipient_name: input.recipientName,
               recipient_phone: input.recipientPhone,
               recipient_address: input.recipientAddress,
               cod_amount: Math.max(0, Math.round(Number(input.codAmount) || 0)),
               ...(input.note ? { note: input.note } : {}),
               ...(input.alternativePhone
                  ? { alternative_phone: input.alternativePhone }
                  : {}),
               ...(input.itemDescription
                  ? { item_description: input.itemDescription }
                  : {}),
            }),
         });
         const parsed = parseSteadfastCreateResponse(data);
         const consignment = (data as Record<string, any>).consignment;
         return {
            ...parsed,
            deliveryCharge: null, // reported only at settlement
            providerStatus:
               typeof consignment?.status === "string"
                  ? consignment.status
                  : null,
            raw: data,
         };
      },

      async getStatus(
         consignmentId: string,
      ): Promise<ConsignmentStatusResult> {
         const cfg = requireConfig();
         const data = await steadfastRequest(
            cfg,
            fetchImpl,
            `/status_by_cid/${encodeURIComponent(consignmentId)}`,
            { method: "GET" },
         );
         return {
            ...parseSteadfastStatusResponse(data),
            raw: data,
         };
      },

      // Reconciliation lookup after an ambiguous create: the
      // merchantRef (invoice) is unique per account, so this
      // answers whether the parcel was actually created.
      async getStatusByInvoice(
         invoice: string,
      ): Promise<ConsignmentStatusResult> {
         const cfg = requireConfig();
         const data = await steadfastRequest(
            cfg,
            fetchImpl,
            `/status_by_invoice/${encodeURIComponent(invoice)}`,
            { method: "GET" },
         );
         return {
            ...parseSteadfastStatusResponse(data),
            raw: data,
         };
      },

      // Return-progress status: only *_received means the goods
      // are physically back with the merchant.
      async getReturnStatus(
         consignmentId: string,
      ): Promise<ConsignmentStatusResult> {
         const cfg = requireConfig();
         const data = await steadfastRequest(
            cfg,
            fetchImpl,
            `/status_with_return_status_by_cid/${encodeURIComponent(consignmentId)}`,
            { method: "GET" },
         );
         return {
            ...parseSteadfastStatusResponse(data),
            raw: data,
         };
      },

      createReturnRequest,

      // Generic capability contract (Phase 3 Step 1) — same
      // implementation as createReturnRequest above.
      requestReturn: createReturnRequest,

      // Generic capability contract — non-mutating credential
      // check (GET /get_balance); never books a shipment.
      async testConnection() {
         await verifySteadfastCredentials(requireConfig(), fetchImpl);
         return { ok: true as const };
      },

      async getReturnRequest(id: string): Promise<ReturnRequestResult> {
         const cfg = requireConfig();
         const data = await steadfastRequest(
            cfg,
            fetchImpl,
            `/return-request/${encodeURIComponent(id)}`,
            { method: "GET" },
         );
         return parseSteadfastReturnRequestResponse(data);
      },
   };
}

/**
 * Safe credential validation: GET /get_balance is a documented
 * non-mutating authenticated endpoint (merchant balance). It
 * creates nothing. Body-level rejection (HTTP 200 with error
 * status) is treated as failure via assertNoBodyRejection.
 */
export async function verifySteadfastCredentials(
   config: SteadfastConfig,
   fetchImpl: FetchLike = createSecureCourierFetch("steadfast") as unknown as FetchLike,
): Promise<void> {
   await steadfastRequest(config, fetchImpl, "/get_balance", {
      method: "GET",
   });
}
