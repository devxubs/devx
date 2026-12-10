/**
 * Courier capability registry (Phase 3, Step 1) — server-side.
 *
 * Single source of truth for what each adapter genuinely
 * supports, verified against the existing adapter code:
 *   - Steadfast: create/status, return request
 *     (createReturnRequest), connection test
 *     (verifySteadfastCredentials via GET /get_balance).
 *     NO cancel endpoint, NO area lookup, NO charge quote.
 *   - Pathao: create/status, area lookup
 *     (listCities/listZones/listAreas), delivery-charge quote
 *     (pricePlan), connection test (verifyPathaoCredentials
 *     via OAuth token issue). NO cancel, NO return request.
 *   - REDX: create/track, cancel, area lookup, charge quote,
 *     connection test. NO documented return-request flow.
 *   - eCourier: create/track, cancel (Initiated only), area
 *     lookup, connection test. NO webhook, NO return request,
 *     NO charge calculator in official v5.5.
 *   - Taratari Express: CREATE-ONLY (bulk create with 1
 *     parcel), area lookup (/get-area), connection test
 *     (/get-balance). Official docs (read 2026-12-10) document
 *     NO tracking/status, cancel, return, webhook, or
 *     charge-quote endpoint — tracking stays false and
 *     getStatus throws; a booked shipment stays active until
 *     manual resolution.
 *   - Shodagor Express / Karatoa Courier / USB Courier:
 *     BLOCKED — no official API evidence/contracts.
 *     Shodagor and USB publish no official API documentation;
 *     Karatoa appears only in a third-party Laravel package
 *     (token + merchant-id claims), which is not an official
 *     contract. All three stay manual-only, all false.
 *   - Paperfly / CarryBee: BLOCKED — official API docs are
 *     panel-gated; no adapter, all capabilities false.
 *   - Sundarban / RX Courier / Bahok / DigiBox (Phase 4
 *     batch 1, re-audited 2026-12-10): BLOCKED — no
 *     authoritative public API documentation/contracts.
 *     Bahok credentials/webhook exist only inside its
 *     merchant panel (third-party setup guides are leads,
 *     not contracts); DigiBox is a smart-locker /
 *     fulfillment network whose API docs are shared only
 *     after partner onboarding — not a conventional
 *     courier adapter. All four stay manual-only,
 *     all capabilities false.
 *   - Courier Fast / S A Paribahan / AJR Courier /
 *     Janani Courier (Phase 4 batch 2, re-audited
 *     2026-12-10): BLOCKED — no authoritative public API
 *     documentation/contracts. Courier Fast and
 *     S A Paribahan market merchant panels / corporate
 *     API integration without publishing contracts;
 *     AJR's official site documents branch services only;
 *     Janani's official terms state physical-office
 *     booking only, online booking unavailable. All four
 *     stay manual-only, all capabilities false.
 * Every other registered provider is manual/configuration-only
 * and declares NO capabilities until a real adapter lands —
 * unsupported capabilities are never presented as working.
 */
import type { CourierProviderId } from "./config";
import { CourierNotImplementedError } from "./errors";
import {
   NO_COURIER_CAPABILITIES,
   type AreaLookupCapableCourierProvider,
   type CancelCapableCourierProvider,
   type ConnectionTestCapableCourierProvider,
   type CourierCapability,
   type CourierCapabilityDeclaration,
   type CourierProvider,
   type DeliveryChargeCapableCourierProvider,
   type ReturnCapableCourierProvider,
} from "./types";
import { COURIER_REGISTRY_NAMES } from "@src/lib/courierSubmission";

export const COURIER_CAPABILITY_DECLARATIONS: Record<
   CourierProviderId,
   CourierCapabilityDeclaration
> = {
   steadfast: Object.freeze({
      createBooking: true,
      tracking: true,
      cancelShipment: false,
      returnRequest: true,
      areaLookup: false,
      deliveryCharge: false,
      connectionTest: true,
   }),
   redx: Object.freeze({
      // Official REDX OpenAPI: create/track/info, cancel via
      // PATCH /parcels status=cancelled, areas, pickup stores,
      // charge calculator, GET /areas connection test.
      // Return/reverse flow values are NOT enumerated in the
      // docs — returnRequest stays false (blocked, not faked).
      createBooking: true,
      tracking: true,
      cancelShipment: true,
      returnRequest: false,
      areaLookup: true,
      deliveryCharge: true,
      connectionTest: true,
   }),
   pathao: Object.freeze({
      createBooking: true,
      tracking: true,
      cancelShipment: false,
      returnRequest: false,
      areaLookup: true,
      deliveryCharge: true,
      connectionTest: true,
   }),
   ecourier: Object.freeze({
      // Official v5.5: order-place/track/cancel-order
      // (Initiated only)/location lists/packages test.
      // No webhook, return, or charge calculator documented.
      createBooking: true,
      tracking: true,
      cancelShipment: true,
      returnRequest: false,
      areaLookup: true,
      deliveryCharge: false,
      connectionTest: true,
   }),
   taratari: Object.freeze({
      // Official docs: create-parcel-bulk (single = 1 parcel),
      // get-area, get-balance, get-shop. NO tracking/status,
      // cancel, return, webhook, or charge quote documented —
      // create-only, never fake the rest.
      createBooking: true,
      tracking: false,
      cancelShipment: false,
      returnRequest: false,
      areaLookup: true,
      deliveryCharge: false,
      connectionTest: true,
   }),
};

export function getCapabilityDeclaration(
   provider: CourierProviderId,
): CourierCapabilityDeclaration {
   return COURIER_CAPABILITY_DECLARATIONS[provider];
}

/**
 * Declaration for any of the 18 registered provider names.
 * Only Steadfast/Pathao/REDX/eCourier/Taratari Express have
 * adapters; all other registry names are
 * manual/configuration-only and declare no capabilities.
 * Unknown names also declare none (never fake support).
 */
export function getRegistryNameCapabilities(
   name: string,
): CourierCapabilityDeclaration {
   if (name === "Steadfast") return COURIER_CAPABILITY_DECLARATIONS.steadfast;
   if (name === "Pathao") return COURIER_CAPABILITY_DECLARATIONS.pathao;
   if (name === "REDX") return COURIER_CAPABILITY_DECLARATIONS.redx;
   if (name === "eCourier") return COURIER_CAPABILITY_DECLARATIONS.ecourier;
   if (name === "Taratari Express")
      return COURIER_CAPABILITY_DECLARATIONS.taratari;
   // Paperfly and CarryBee stay BLOCKED (panel-gated official
   // docs) — explicit all-false, never fake API support.
   if (name === "Paperfly" || name === "CarryBee")
      return NO_COURIER_CAPABILITIES;
   // Phase 4 batch 1: Sundarban / RX Courier / Bahok /
   // DigiBox stay BLOCKED (no authoritative public API
   // contracts; DigiBox is locker/fulfillment, partner-gated)
   // — explicit all-false, manual-only.
   if (
      name === "Sundarban" ||
      name === "RX Courier" ||
      name === "Bahok" ||
      name === "DigiBox"
   )
      return NO_COURIER_CAPABILITIES;
   // Phase 4 batch 2: Courier Fast / S A Paribahan /
   // AJR Courier / Janani Courier stay BLOCKED (marketing,
   // merchant panel, branch network, or physical-booking
   // evidence only — no authoritative API contracts)
   // — explicit all-false, manual-only.
   if (
      name === "Courier Fast" ||
      name === "S A Paribahan" ||
      name === "AJR Courier" ||
      name === "Janani Courier"
   )
      return NO_COURIER_CAPABILITIES;
   // Shodagor Express / Karatoa Courier / USB Courier stay
   // BLOCKED (no official API evidence; Karatoa only via a
   // third-party Laravel package, not an official contract)
   // — explicit all-false, manual-only.
   if (
      name === "Shodagor Express" ||
      name === "Karatoa Courier" ||
      name === "USB Courier"
   )
      return NO_COURIER_CAPABILITIES;
   return NO_COURIER_CAPABILITIES;
}

export function isRegisteredProviderName(name: string): boolean {
   return (COURIER_REGISTRY_NAMES as readonly string[]).includes(name);
}

export function supportsCapability(
   provider: CourierProvider | CourierProviderId,
   capability: CourierCapability,
): boolean {
   const declaration =
      typeof provider === "string"
         ? COURIER_CAPABILITY_DECLARATIONS[provider]
         : provider.capabilities;
   return declaration?.[capability] === true;
}

/**
 * Assert a capability before invoking it. Throws
 * CourierNotImplementedError for unsupported capabilities so a
 * caller can never silently fake-cancel/return/quote.
 */
export function requireCapability(
   provider: CourierProvider,
   capability: CourierCapability,
): void {
   if (!supportsCapability(provider, capability)) {
      throw new CourierNotImplementedError(
         provider.id,
         `Courier provider "${provider.id}" does not support capability "${capability}".`,
      );
   }
}

function hasMethod(provider: CourierProvider, method: string): boolean {
   return (
      typeof (provider as unknown as Record<string, unknown>)[method] ===
      "function"
   );
}

/** Typed guards: declaration AND a real method must both exist. */
export function canCancelShipment(
   provider: CourierProvider,
): provider is CancelCapableCourierProvider {
   return (
      supportsCapability(provider, "cancelShipment") &&
      hasMethod(provider, "cancelShipment")
   );
}

export function canRequestReturn(
   provider: CourierProvider,
): provider is ReturnCapableCourierProvider {
   return (
      supportsCapability(provider, "returnRequest") &&
      hasMethod(provider, "requestReturn")
   );
}

export function canLookupAreas(
   provider: CourierProvider,
): provider is AreaLookupCapableCourierProvider {
   return (
      supportsCapability(provider, "areaLookup") &&
      hasMethod(provider, "lookupAreas")
   );
}

export function canCalculateDeliveryCharge(
   provider: CourierProvider,
): provider is DeliveryChargeCapableCourierProvider {
   return (
      supportsCapability(provider, "deliveryCharge") &&
      hasMethod(provider, "calculateDeliveryCharge")
   );
}

export function canTestConnection(
   provider: CourierProvider,
): provider is ConnectionTestCapableCourierProvider {
   return (
      supportsCapability(provider, "connectionTest") &&
      hasMethod(provider, "testConnection")
   );
}
