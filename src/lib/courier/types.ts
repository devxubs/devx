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
   /** Merchant store id (Pathao store / REDX pickup_store_id). */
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
   /** eCourier recipient location names (documented mandatory
    * strings, each ≤40 chars) + zip + assigned package code.
    * recipientArea is also the Taratari Express documented
    * mandatory `area` name (from /get-area) — explicit input,
    * never guessed from the address. */
   recipientCity?: string;
   recipientThana?: string;
   recipientArea?: string;
   recipientZip?: string;
   packageCode?: string;
   /** Exchange parcel flag — only sent where the provider
    * documents it (Taratari `exchange`). Never invented for
    * providers without a documented field (eCourier v5.5). */
   exchange?: boolean;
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

/**
 * Optional capability vocabulary (Phase 3, Step 1). Every
 * provider declares each capability explicitly; a capability is
 * only ever `true` when a real adapter method implements it.
 * Manual/configuration-only providers declare all `false` —
 * unsupported capabilities are never presented as working.
 */
export type CourierCapability =
   | "createBooking"
   | "tracking"
   | "cancelShipment"
   | "returnRequest"
   | "areaLookup"
   | "deliveryCharge"
   | "connectionTest";

export type CourierCapabilityDeclaration = Readonly<
   Record<CourierCapability, boolean>
>;

/** Declaration for manual/configuration-only providers. */
export const NO_COURIER_CAPABILITIES: CourierCapabilityDeclaration =
   Object.freeze({
      createBooking: false,
      tracking: false,
      cancelShipment: false,
      returnRequest: false,
      areaLookup: false,
      deliveryCharge: false,
      connectionTest: false,
   });

export interface CourierProvider {
   readonly id: CourierProviderId;
   /** Explicit capability declaration — see capabilities.ts. */
   readonly capabilities: CourierCapabilityDeclaration;
   createConsignment(
      input: CreateConsignmentInput,
   ): Promise<CreateConsignmentResult>;
   getStatus(consignmentId: string): Promise<ConsignmentStatusResult>;
}

// ---------------------------------------------------------------------------
// Optional capability contracts. An adapter implements only the
// interfaces its provider genuinely supports (verified against
// provider documentation/code); callers must check the
// declaration (capabilities.ts guards) before invoking.
// ---------------------------------------------------------------------------

export interface CancelShipmentInput {
   consignmentId: string;
   reason?: string;
}

export interface CancelShipmentResult {
   consignmentId: string;
   /** Provider's raw cancellation status string, unmapped. */
   providerStatus: string;
   raw: unknown;
}

export interface CancelCapableCourierProvider extends CourierProvider {
   cancelShipment(
      input: CancelShipmentInput,
   ): Promise<CancelShipmentResult>;
}

export interface ReturnRequestInput {
   consignmentId: string;
   reason: string;
}

export interface ReturnCapableCourierProvider extends CourierProvider {
   requestReturn(input: ReturnRequestInput): Promise<ReturnRequestResult>;
}

export type CourierAreaLevel = "city" | "zone" | "area";

export interface AreaLookupInput {
   level: CourierAreaLevel;
   /** Parent location id; required for zone/area levels. */
   parentId?: string | number;
}

export interface CourierAreaLocation {
   id: string | number;
   name: string;
}

export interface AreaLookupResult {
   level: CourierAreaLevel;
   locations: CourierAreaLocation[];
   raw?: unknown;
}

export interface AreaLookupCapableCourierProvider extends CourierProvider {
   lookupAreas(input: AreaLookupInput): Promise<AreaLookupResult>;
}

export interface DeliveryChargeInput {
   weightKg: number;
   recipientCityId?: number;
   recipientZoneId?: number;
   recipientAreaId?: number;
   /** Pickup area id (REDX charge calculator requires it). */
   pickupAreaId?: number;
   codAmount?: number;
}

export interface DeliveryChargeResult {
   /** Quoted delivery charge in BDT; null when provider omits it. */
   deliveryCharge: number | null;
   raw: unknown;
}

export interface DeliveryChargeCapableCourierProvider
   extends CourierProvider {
   calculateDeliveryCharge(
      input: DeliveryChargeInput,
   ): Promise<DeliveryChargeResult>;
}

export interface ConnectionTestResult {
   ok: true;
   raw?: unknown;
}

export interface ConnectionTestCapableCourierProvider
   extends CourierProvider {
   /** Non-mutating credential check; never books a shipment. */
   testConnection(): Promise<ConnectionTestResult>;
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
