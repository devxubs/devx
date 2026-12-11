/**
 * Smart courier recommendation (Phase 6) — deterministic,
 * capability-aware, never books. Eligibility is a hard gate;
 * scoring only ranks eligible providers.
 */
import type { CourierProviderId } from "./config";
import { COURIER_CAPABILITY_DECLARATIONS } from "./capabilities";
import type { ChargeQuote } from "./chargeComparison";
import { getProviderEta, type CourierEta } from "./eta";

export interface RecommendationInput {
   destination?: string;
   weightKg?: number | null;
   codAmount?: number | null;
   recipientCityId?: number | null;
   recipientZoneId?: number | null;
   recipientArea?: string | null;
   recipientCity?: string | null;
   recipientThana?: string | null;
   recipientZip?: string | null;
   packageCode?: string | null;
   recipientAreaId?: number | null;
   pickupLocationId?: string | null;
}

export interface ProviderCandidate {
   provider: CourierProviderId;
   label: string;
   configured: boolean;
   active: boolean;
   bookingEnabled: boolean;
}

export interface Recommendation {
   provider: CourierProviderId;
   label: string;
   eligible: boolean;
   score: number;
   reasons: string[];
   charge: ChargeQuote | { available: false; deliveryCharge: null; source: "unavailable"; reason: string };
   eta: CourierEta;
}

function inputGaps(provider: CourierProviderId, input: RecommendationInput): string[] {
   const gaps: string[] = [];
   if (provider === "pathao") {
      if (!input.recipientCityId) gaps.push("Pathao recipient city ID is required for a quote/booking.");
      if (!input.recipientZoneId) gaps.push("Pathao recipient zone ID is required for a quote/booking.");
      const w = input.weightKg ?? 1;
      if (w < 0.5 || w > 10) gaps.push("Pathao weight must be 0.5–10 kg.");
   }
   if (provider === "ecourier") {
      if (!input.recipientCity?.trim()) gaps.push("eCourier recipient city is required.");
      if (!input.recipientThana?.trim()) gaps.push("eCourier recipient thana is required.");
      if (!input.recipientArea?.trim()) gaps.push("eCourier recipient area is required.");
      if (!input.recipientZip?.trim()) gaps.push("eCourier recipient zip is required.");
      if ((input.codAmount ?? 0) <= 0) gaps.push("eCourier requires COD above 0 (prepaid undefined in v5.5).");
   }
   if (provider === "taratari" && !input.recipientArea?.trim())
      gaps.push("Taratari recipient area is required.");
   return gaps;
}

export function recommendCouriers(
   input: RecommendationInput,
   candidates: ProviderCandidate[],
   charges: ChargeQuote[] = [],
   priority: CourierProviderId[] = [],
): Recommendation[] {
   const chargeBy = new Map(charges.map((c) => [c.provider, c]));
   const results = candidates.map((c): Recommendation => {
      const caps = COURIER_CAPABILITY_DECLARATIONS[c.provider];
      const reasons: string[] = [];
      let eligible = true;
      if (!caps.createBooking) { eligible = false; reasons.push("No booking capability."); }
      if (!c.configured) { eligible = false; reasons.push("Provider is not configured."); }
      if (!c.active) { eligible = false; reasons.push("Provider is not active."); }
      const gaps = inputGaps(c.provider, input);
      // Missing provider inputs block recommendation for that
      // provider (staff can supply them and re-run).
      if (gaps.length) { eligible = false; reasons.push(...gaps); }
      if (!c.bookingEnabled)
         reasons.push("Live booking switch is OFF; recommendation only, no booking will occur.");
      const charge = chargeBy.get(c.provider) ?? {
         available: false as const, deliveryCharge: null, source: "unavailable" as const,
         reason: caps.deliveryCharge
            ? "Charge quote was not requested or destination IDs are missing."
            : "No verified delivery-charge API for this provider.",
      };
      let score = 0;
      if (eligible) {
         score += 100;
         if (charge.available && charge.deliveryCharge !== null) {
            score += Math.max(0, 50 - Math.min(50, charge.deliveryCharge / 10));
            reasons.push(`Provider-quoted delivery charge ৳${charge.deliveryCharge}.`);
         } else reasons.push("Delivery charge unavailable from provider API.");
         if (caps.tracking) { score += 15; reasons.push("Tracking supported."); }
         else reasons.push("Create-only: no tracking API.");
         if (caps.cancelShipment) score += 5;
         if (caps.returnRequest) score += 5;
         const idx = priority.indexOf(c.provider);
         if (idx >= 0) score += Math.max(0, 10 - idx);
      }
      return {
         provider: c.provider, label: c.label, eligible,
         score: Math.round(score * 100) / 100, reasons,
         charge, eta: getProviderEta(c.provider),
      };
   });
   return results.sort((a, b) =>
      Number(b.eligible) - Number(a.eligible) ||
      b.score - a.score ||
      a.label.localeCompare(b.label),
   );
}
