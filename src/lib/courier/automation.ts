/**
 * Courier automation service (Phase 6) — recommendation,
 * charge comparison, assignment and history orchestration.
 * Recommendation/assignment never book. Sanitized audit only.
 */
import { prisma } from "@src/lib/prisma";
import { logAudit, type AuditActor } from "@src/lib/audit";
import {
   COURIER_PROVIDER_IDS, resolveBookingSwitches,
   type CourierProviderId,
} from "./config";
import { getAllProviderHealth } from "./credentials";
import { getCourierProvider } from "./index";
import { canCalculateDeliveryCharge } from "./capabilities";
import { resolveAutomationConfig, type CourierAutomationConfig } from "./automationConfig";
import { compareDeliveryCharges } from "./chargeComparison";
import { recommendCouriers, type RecommendationInput } from "./recommendation";
import { assignCourierToOrder, matchAssignmentRule, PROVIDER_LABELS } from "./assignment";
import { resolvePickupAreaForQuote } from "./pickupLocations";

export async function loadAutomationConfig(db: any = prisma): Promise<CourierAutomationConfig> {
   const settings = await db.storeSetting.findUnique({
      where: { id: "default" }, select: { customConfig: true },
   }).catch(() => null);
   return resolveAutomationConfig(settings?.customConfig);
}

export async function providerCandidates(db: any = prisma) {
   const [health, rows, settings] = await Promise.all([
      getAllProviderHealth(db).catch(() => []),
      db.courierProvider.findMany({}).catch(() => []),
      db.storeSetting.findUnique({ where: { id: "default" }, select: { customConfig: true } }).catch(() => null),
   ]);
   const switches = resolveBookingSwitches(settings?.customConfig);
   return COURIER_PROVIDER_IDS.map((provider) => {
      const healthEntry = health.find((h: any) => h.provider === provider);
      return {
         provider,
         label: PROVIDER_LABELS[provider],
         configured: healthEntry?.effectiveConfigured === true,
         // No active API provider row = not added/deactivated in
         // Settings = not active (env-only is not bookable).
         active: rows.some(
            (r: any) => r.adapterId === provider &&
               r.integrationType === "API" && r.isActive === true,
         ),
         bookingEnabled: switches.globalEnabled && switches.providerEnabled[provider],
         cacheScope: typeof healthEntry?.cacheScope === "string"
            ? healthEntry.cacheScope : "",
      };
   });
}

export async function recommendForOrder(
   input: RecommendationInput,
   actor: AuditActor,
   deps: { db?: any; quoter?: any } = {},
) {
   const db = deps.db ?? prisma;
   const config = await loadAutomationConfig(db);
   const candidates = await providerCandidates(db);
   const configured = candidates
      .filter((c) => c.configured && c.active)
      .map((c) => c.provider);
   const cacheScopes = Object.fromEntries(
      candidates.map((c) => [c.provider, c.cacheScope]),
   );
   // Batch 3: REDX quote requires pickup_area_id — explicit
   // location hard-fails without it, default location supplies
   // it, otherwise the quote stays honestly unavailable.
   const pickupAreaId = await resolvePickupAreaForQuote(db, input.pickupLocationId);
   const charges = await compareDeliveryCharges(
      {
         weightKg: input.weightKg ?? 1,
         recipientCityId: input.recipientCityId ?? undefined,
         recipientZoneId: input.recipientZoneId ?? undefined,
         recipientAreaId: input.recipientAreaId ?? undefined,
         pickupAreaId,
         codAmount: input.codAmount ?? undefined,
      },
      deps.quoter ?? (async (provider: CourierProviderId, q: any) => {
         const client = await getCourierProvider(provider, process.env, db);
         if (!canCalculateDeliveryCharge(client)) throw new Error("unsupported");
         return client.calculateDeliveryCharge(q);
      }),
      { configured, cacheScopes },
   );
   const recommendations = recommendCouriers(input, candidates, charges, config.providerPriority);
   try {
      await logAudit(db, {
         actor, action: "UPDATE", entityType: "SETTING", entityId: "courier-automation",
         summary: `Courier recommendation generated: ${recommendations.find((r) => r.eligible)?.label ?? "none eligible"}`,
         changes: { operation: "recommendation_generated", eligible: recommendations.filter((r) => r.eligible).map((r) => r.provider) },
      });
   } catch { /* history best-effort */ }
   return { enabled: config.recommendationEnabled, recommendations, charges };
}

export async function autoAssignOrder(
   orderId: string,
   ctx: { destination?: string; weightKg?: number | null; codAmount?: number | null },
   actor: AuditActor,
   deps: { db?: any } = {},
) {
   const db = deps.db ?? prisma;
   const config = await loadAutomationConfig(db);
   const candidates = await providerCandidates(db);
   const eligible = candidates.filter((c) => c.configured && c.active).map((c) => c.provider);
   const match = matchAssignmentRule(config.assignmentRules, ctx, eligible);
   if (!match) return { assigned: false, duplicate: false, reason: "No assignment rule matched an eligible provider." };
   return assignCourierToOrder({
      orderId, provider: match.provider,
      reason: `Matched assignment rule ${match.rule.id}.`,
      actor, config, eligible,
   }, deps);
}

export async function automationHistory(db: any = prisma, limit = 50) {
   const [audits, events] = await Promise.all([
      db.auditLog.findMany({
         where: { entityType: { in: ["COURIER_SHIPMENT", "ORDER", "SETTING"] } },
         orderBy: { createdAt: "desc" }, take: limit,
      }).catch(() => []),
      db.courierShipmentEvent.findMany({
         where: { type: { in: ["AUTO_RETRY_ATTEMPTED", "AUTO_RETRY_SUCCEEDED", "AUTO_RETRY_FAILED", "SYNC_FAILED"] } },
         orderBy: { createdAt: "desc" }, take: limit,
      }).catch(() => []),
   ]);
   return {
      audits: audits
         .filter((a: any) => /courier|assignment|recommendation|auto|sync/i.test(`${a.summary} ${JSON.stringify(a.changes ?? {})}`))
         .map((a: any) => ({ id: a.id, at: a.createdAt, actor: a.actorLabel, summary: a.summary, operation: a.changes?.operation ?? null })),
      events: events.map((e: any) => ({ id: e.id, at: e.createdAt, type: e.type, shipmentId: e.shipmentId })),
   };
}
