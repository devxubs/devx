/**
 * Steadfast webhook processing (Phase C3) — SERVER-SIDE ONLY.
 *
 * Documented contract: merchant panel Callback URL + Bearer auth
 * token; POSTs { consignment_id, invoice, status, cod_amount,
 * updated_at } with Authorization: Bearer <token>. The token is
 * the STEADFAST_WEBHOOK_TOKEN server env value, compared in
 * constant time, never logged or returned.
 *
 * Pathao: signature scheme is NOT publicly documented, so no
 * public Pathao webhook is exposed — scheduled polling covers
 * Pathao tracking instead (see reconcile route).
 *
 * Protections: authentication, payload validation, shipment
 * matching by consignment ID + invoice, unknown-shipment
 * rejection, duplicate-event detection (consignment+status+
 * updated_at), monotonic state application (late/replayed
 * notifications cannot resurrect terminal shipments), sanitized
 * event logging (no PII beyond IDs/status).
 */
import { createHash, timingSafeEqual } from "crypto";
import { prisma } from "@src/lib/prisma";
import { applyProviderStatus } from "./booking";

export function verifyWebhookToken(
   authorizationHeader: string | null,
   expectedToken: string | undefined,
): boolean {
   if (!expectedToken || !authorizationHeader) return false;
   const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
   if (!match) return false;
   const provided = createHash("sha256").update(match[1].trim()).digest();
   const expected = createHash("sha256").update(expectedToken).digest();
   return timingSafeEqual(provided, expected);
}

export interface SteadfastWebhookPayload {
   consignmentId: string;
   invoice: string | null;
   status: string;
   updatedAt: string | null;
}

export function parseSteadfastWebhook(
   body: unknown,
): SteadfastWebhookPayload | null {
   if (!body || typeof body !== "object" || Array.isArray(body)) return null;
   const record = body as Record<string, unknown>;
   const rawId = record.consignment_id;
   const status = record.status;
   if (
      (typeof rawId !== "string" && typeof rawId !== "number") ||
      !String(rawId).trim() ||
      typeof status !== "string" ||
      !status.trim() ||
      status.length > 100
   ) {
      return null;
   }
   return {
      consignmentId: String(rawId).trim(),
      invoice:
         typeof record.invoice === "string" && record.invoice.trim()
            ? record.invoice.trim()
            : null,
      status: status.trim(),
      updatedAt:
         typeof record.updated_at === "string" ? record.updated_at : null,
   };
}

export async function processSteadfastWebhook(
   payload: SteadfastWebhookPayload,
   db: any = prisma,
): Promise<
   | { outcome: "applied" | "duplicate" | "recorded" }
   | { outcome: "unknown_shipment" }
> {
   const shipment = await db.courierShipment.findFirst({
      where: { provider: "steadfast", consignmentId: payload.consignmentId },
   });
   if (!shipment) return { outcome: "unknown_shipment" };
   if (payload.invoice && payload.invoice !== shipment.merchantRef) {
      return { outcome: "unknown_shipment" };
   }
   const webhookKey = `${payload.consignmentId}|${payload.status}|${payload.updatedAt ?? ""}`;
   const duplicate = await db.courierShipmentEvent.findFirst({
      where: { shipmentId: shipment.id, type: "WEBHOOK" },
      orderBy: { createdAt: "desc" },
   });
   // Duplicate detection against the most recent webhook event;
   // monotonic state guard covers older replays.
   if (
      duplicate?.detail &&
      typeof duplicate.detail === "object" &&
      (duplicate.detail as any).webhookKey === webhookKey
   ) {
      return { outcome: "duplicate" };
   }
   const before = shipment.shipmentState;
   const updated = await applyProviderStatus(
      db,
      shipment,
      payload.status,
      { id: null, label: "Steadfast webhook" },
      "WEBHOOK",
   );
   // Stamp the dedup key onto the event just written.
   const latest = await db.courierShipmentEvent.findFirst({
      where: { shipmentId: shipment.id, type: "WEBHOOK" },
      orderBy: { createdAt: "desc" },
   });
   if (latest) {
      await db.courierShipmentEvent.update({
         where: { id: latest.id },
         data: {
            detail: {
               ...(latest.detail && typeof latest.detail === "object"
                  ? latest.detail
                  : {}),
               webhookKey,
               updatedAt: payload.updatedAt,
            },
         },
      });
   }
   return {
      outcome: updated.shipmentState !== before ? "applied" : "recorded",
   };
}
