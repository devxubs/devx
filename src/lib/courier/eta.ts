/**
 * Delivery ETA layer (Phase 6) — honest by construction.
 * No active provider has verified/documented ETA support in
 * code, so every provider returns unavailable. The
 * normalization helpers exist so a future documented ETA field
 * can be adopted without inventing dates today.
 */
import type { CourierProviderId } from "./config";

export type CourierEta =
   | { available: true; source: "provider"; earliest: string; latest: string }
   | { available: false; source: "unavailable"; reason: string };

export const ETA_UNAVAILABLE_REASON =
   "No verified provider ETA is available for this courier.";

export function getProviderEta(provider: CourierProviderId): CourierEta {
   void provider;
   return { available: false, source: "unavailable", reason: ETA_UNAVAILABLE_REASON };
}

/**
 * Normalize a future documented provider ETA window. Invalid,
 * inverted, or non-date input returns unavailable — never a
 * fabricated or guessed date. Output is UTC ISO; display
 * layers convert to Asia/Dhaka.
 */
export function normalizeEtaWindow(
   earliest: unknown,
   latest: unknown,
): CourierEta {
   const a = typeof earliest === "string" ? new Date(earliest) : null;
   const b = typeof latest === "string" ? new Date(latest) : null;
   if (!a || !b || Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a)
      return { available: false, source: "unavailable", reason: ETA_UNAVAILABLE_REASON };
   return { available: true, source: "provider", earliest: a.toISOString(), latest: b.toISOString() };
}
