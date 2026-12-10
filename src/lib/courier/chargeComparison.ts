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
/** Hard bound: oldest entries are evicted (LRU) past this size. */
export const CHARGE_CACHE_MAX_ENTRIES = 200;
const cache = new Map<string, { at: number; quote: ChargeQuote }>();

function cacheSet(key: string, entry: { at: number; quote: ChargeQuote }, now: number) {
   // Prune expired entries first, then evict least-recently-used.
   for (const [k, v] of cache) {
      if (now - v.at >= TTL_MS) cache.delete(k);
   }
   cache.delete(key);
   cache.set(key, entry);
   while (cache.size > CHARGE_CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
   }
}

export function clearChargeCache(): void {
   cache.clear();
}

function cacheKey(
   provider: string,
   input: DeliveryChargeInput,
   scope: string,
): string {
   return [
      provider,
      // Effective base URL + store/account hash: a credential or
      // store change must never serve the previous account's quote.
      scope,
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
   opts: {
      configured?: CourierProviderId[];
      now?: number;
      /** Per-provider effective baseUrl/store hash (see credentials). */
      cacheScopes?: Partial<Record<CourierProviderId, string>>;
   } = {},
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
         const key = cacheKey(provider, input, opts.cacheScopes?.[provider] ?? "");
         const hit = cache.get(key);
         if (hit && now - hit.at < TTL_MS) {
            cache.delete(key); // LRU refresh
            cache.set(key, hit);
            return { ...hit.quote, cached: true };
         }
         if (hit) cache.delete(key);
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
            cacheSet(key, { at: now, quote }, now);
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
