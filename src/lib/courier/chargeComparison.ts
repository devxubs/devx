/**
 * Delivery-charge comparison (Phase 6) — Pathao + REDX only.
 * Parallel quotes with per-provider error isolation, short-TTL
 * success cache (failures never cached), BDT normalization.
 * Other providers are explicitly unavailable — never estimated.
 */
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "./config";
import { COURIER_CAPABILITY_DECLARATIONS } from "./capabilities";
import type { DeliveryChargeInput } from "./types";
import { CourierError } from "./errors";

export interface ChargeQuote {
   provider: CourierProviderId;
   available: boolean;
   /** BDT when available. */
   deliveryCharge: number | null;
   source: "provider_api" | "unavailable";
   reason?: string;
   cached?: boolean;
}

export type ChargeQuoter = (
   provider: CourierProviderId,
   input: DeliveryChargeInput,
) => Promise<{ deliveryCharge: number | null }>;

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; quote: ChargeQuote }>();

export function clearChargeCache(): void {
   cache.clear();
}

function cacheKey(provider: string, input: DeliveryChargeInput): string {
   return [
      provider,
      input.recipientCityId ?? "",
      input.recipientZoneId ?? "",
      input.recipientAreaId ?? "",
      input.pickupAreaId ?? "",
      Math.round((input.weightKg || 0) * 2) / 2, // 0.5kg bucket
      input.codAmount ?? "",
   ].join(":");
}

export async function compareDeliveryCharges(
   input: DeliveryChargeInput,
   quoter: ChargeQuoter,
   opts: { configured?: CourierProviderId[]; now?: number } = {},
): Promise<ChargeQuote[]> {
   const now = opts.now ?? Date.now();
   return Promise.all(
      COURIER_PROVIDER_IDS.map(async (provider): Promise<ChargeQuote> => {
         if (!COURIER_CAPABILITY_DECLARATIONS[provider].deliveryCharge)
            return {
               provider, available: false, deliveryCharge: null,
               source: "unavailable",
               reason: "No verified delivery-charge API for this provider.",
            };
         if (opts.configured && !opts.configured.includes(provider))
            return {
               provider, available: false, deliveryCharge: null,
               source: "unavailable", reason: "Provider is not configured.",
            };
         const key = cacheKey(provider, input);
         const hit = cache.get(key);
         if (hit && now - hit.at < TTL_MS) return { ...hit.quote, cached: true };
         try {
            const { deliveryCharge } = await quoter(provider, input);
            if (typeof deliveryCharge !== "number" || !Number.isFinite(deliveryCharge) || deliveryCharge < 0)
               return {
                  provider, available: false, deliveryCharge: null,
                  source: "unavailable",
                  reason: "Provider did not return a valid charge.",
               };
            const quote: ChargeQuote = {
               provider, available: true,
               deliveryCharge: Math.round(deliveryCharge * 100) / 100,
               source: "provider_api",
            };
            cache.set(key, { at: now, quote });
            return quote;
         } catch (err) {
            // Isolated failure; never cached, never leaks payloads.
            return {
               provider, available: false, deliveryCharge: null,
               source: "unavailable",
               reason:
                  err instanceof CourierError
                     ? err.message
                     : "Charge quote failed for this provider.",
            };
         }
      }),
   );
}
