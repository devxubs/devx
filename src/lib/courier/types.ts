/**
 * Courier provider contract (Phase 4, D5) — server-side only.
 *
 * One provider-agnostic interface for every courier integration.
 * The internal order keeps the provider's RAW status string
 * (Order.courierProviderStatus) alongside the mapped internal
 * value (Order.courierStatus), so a provider vocabulary surprise
 * never loses information — results here therefore always carry
 * both the parsed fields and the untouched `raw` payload.
 */
import type { CourierProviderId } from "./config";

export interface CreateConsignmentInput {
   /** Unique order reference the provider echoes back (orderId). */
   invoice: string;
   recipientName: string;
   recipientPhone: string;
   recipientAddress: string;
   /** Amount to collect on delivery, in BDT (0 when prepaid). */
   codAmount: number;
   note?: string;
   /** Parcel weight in kg (Pathao requires 0.5–10 when booking). */
   weightKg?: number;
   /** Merchant store id (Pathao books against a store). */
   storeId?: string;
   /** Pathao resolved location IDs. Omit entirely to let Pathao
    * auto-resolve from the address — never send null/fabricated. */
   recipientCityId?: number;
   recipientZoneId?: number;
   recipientAreaId?: number;
   /** Item quantity (Pathao item_quantity, default 1). */
   itemQuantity?: number;
   /** Goods description (Steadfast item_description / Pathao item_description). */
   itemDescription?: string;
   /** Secondary phone (Steadfast alternative_phone / Pathao recipient_secondary_phone). */
   alternativePhone?: string;
}

export interface CreateConsignmentResult {
   consignmentId: string;
   trackingCode: string;
   /** Provider delivery fee when returned at booking (Pathao);
    * Steadfast reports charges only at settlement. */
   deliveryCharge?: number | null;
   /** Provider's initial raw status when returned (e.g. in_review / Pending). */
   providerStatus?: string | null;
   raw: unknown;
}

export interface ConsignmentStatusResult {
   /** The provider's own status string, unmapped. */
   providerStatus: string;
   raw: unknown;
}

export interface CourierProvider {
   readonly id: CourierProviderId;
   createConsignment(
      input: CreateConsignmentInput,
   ): Promise<CreateConsignmentResult>;
   getStatus(consignmentId: string): Promise<ConsignmentStatusResult>;
}

/** Steadfast return-request (Phase C1). A request is NOT a
 * cancellation: the provider decides, and only provider-confirmed
 * outcomes move shipmentState. Pathao has no documented
 * equivalent and must not invent one. */
export interface ReturnRequestResult {
   returnRequestId: string;
   /** Provider request status: pending | approved | processing | completed | cancelled. */
   requestStatus: string;
   raw: unknown;
}
