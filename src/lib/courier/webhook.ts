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
 * REDX (Phase 3 Step 2): official docs specify a callback URL
 * with credentials in query parameters
 * (https://example.com/callback?token=<token>) POSTing
 * { tracking_number, timestamp, status, message_en, message_bn,
 * invoice_number, delivery_type }. The token is the
 * REDX_WEBHOOK_TOKEN server env value, constant-time compared,
 * never logged. No signature/HMAC is documented.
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

function tokenMatches(
   providedToken: string | null | undefined,
   expectedToken: string | undefined,
): boolean {
   if (!expectedToken || !providedToken) return false;
   const provided = createHash("sha256").update(providedToken.trim()).digest();
   const expected = createHash("sha256").update(expectedToken).digest();
   return timingSafeEqual(provided, expected);
}

export function verifyWebhookToken(
   authorizationHeader: string | null,
   expectedToken: string | undefined,
): boolean {
   if (!authorizationHeader) return false;
   const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
   if (!match) return false;
   return tokenMatches(match[1], expectedToken);
}

/** REDX documented scheme: token in the callback URL query. */
export function verifyRedxWebhookToken(
   queryToken: string | null,
   expectedToken: string | undefined,
): boolean {
   return tokenMatches(queryToken, expectedToken);
}

const MAX_CONSIGNMENT_ID_LENGTH = 64;
const MAX_INVOICE_LENGTH = 100;
const MAX_UPDATED_AT_LENGTH = 64;

function cappedInvoice(v: unknown): string | null | undefined {
   if (v === undefined || v === null) return null;
   if (typeof v !== "string") return undefined; // malformed
   const trimmed = v.trim();
   if (!trimmed) return null;
   return trimmed.length <= MAX_INVOICE_LENGTH ? trimmed : undefined;
}

function cappedUpdatedAt(v: unknown): string | null | undefined {
   if (v === undefined || v === null) return null;
   if (typeof v !== "string") return null;
   return v.length <= MAX_UPDATED_AT_LENGTH ? v : undefined;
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
      status.length > 100 ||
      String(rawId).trim().length > MAX_CONSIGNMENT_ID_LENGTH ||
      cappedInvoice(record.invoice) === undefined ||
      cappedUpdatedAt(record.updated_at) === undefined
   ) {
      return null;
   }
   return {
      consignmentId: String(rawId).trim(),
      invoice: cappedInvoice(record.invoice) ?? null,
      status: status.trim(),
      updatedAt: cappedUpdatedAt(record.updated_at) ?? null,
   };
}

export async function processSteadfastWebhook(
   payload: SteadfastWebhookPayload,
   db: any = prisma,
): Promise<
   | { outcome: "applied" | "duplicate" | "recorded" }
   | { outcome: "unknown_shipment" }
> {
   return processProviderWebhook(payload, "steadfast", "Steadfast webhook", db);
}

/**
 * Dead-letter visibility (Phase 5 Batch C): rejected/failed
 * webhook deliveries are recorded as sanitized AuditLog rows —
 * provider, outcome and consignment ID only; never the token,
 * payload, or message text. Recovery is a status refresh /
 * reconciliation against the provider, never payload replay
 * (the payload is deliberately not stored).
 */
/**
 * Rejected-webhook audit flood guard: identical
 * provider+outcome(+consignment) rows are sampled — at most
 * one row per key per window per process, with a suppressed
 * count folded into the next written row. A flood of bad-auth
 * deliveries therefore cannot fill the audit table, while the
 * first occurrence and periodic summaries stay visible.
 * In-process only (documented): each instance samples
 * independently, which still bounds growth per instance.
 */
export const WEBHOOK_AUDIT_SAMPLE_WINDOW_MS = 60_000;
const webhookAuditSample = new Map<string, { lastAt: number; suppressed: number }>();
export function shouldRecordWebhookOutcome(
   key: string,
   now: number = Date.now(),
): { record: boolean; suppressed: number } {
   const entry = webhookAuditSample.get(key);
   if (!entry || now - entry.lastAt >= WEBHOOK_AUDIT_SAMPLE_WINDOW_MS) {
      const suppressed = entry?.suppressed ?? 0;
      webhookAuditSample.set(key, { lastAt: now, suppressed: 0 });
      // Bound the map itself.
      if (webhookAuditSample.size > 500) {
         for (const [k, v] of webhookAuditSample)
            if (now - v.lastAt >= WEBHOOK_AUDIT_SAMPLE_WINDOW_MS) webhookAuditSample.delete(k);
      }
      return { record: true, suppressed };
   }
   entry.suppressed += 1;
   return { record: false, suppressed: entry.suppressed };
}
export function resetWebhookAuditSampling(): void { webhookAuditSample.clear(); }

export async function recordWebhookOutcome(
   db: any,
   provider: string,
   outcome:
      | "rejected_auth"
      | "invalid_payload"
      | "unknown_shipment"
      | "processing_failed",
   consignmentId?: string | null,
): Promise<void> {
   const sample = shouldRecordWebhookOutcome(
      `${provider}:${outcome}:${consignmentId ?? ""}`,
   );
   if (!sample.record) return;
   try {
      await db?.auditLog?.create({
         data: {
            actorId: null,
            actorLabel: `${provider} webhook`,
            action: "UPDATE",
            entityType: "COURIER_WEBHOOK",
            entityId: provider,
            entityCustomId: consignmentId ? String(consignmentId).slice(0, 64) : null,
            summary: `${provider} webhook ${outcome.replace(/_/g, " ")}`,
            changes: { provider, outcome, ...(sample.suppressed > 0 ? { suppressedSinceLast: sample.suppressed } : {}) },
         },
      });
   } catch {
      // Visibility must never break webhook handling itself.
   }
}

async function processProviderWebhook(
   payload: SteadfastWebhookPayload,
   provider: string,
   label: string,
   db: any,
): Promise<
   | { outcome: "applied" | "duplicate" | "recorded" }
   | { outcome: "unknown_shipment" }
> {
   const shipment = await db.courierShipment.findFirst({
      where: { provider, consignmentId: payload.consignmentId },
   });
   if (!shipment) {
      await recordWebhookOutcome(db, provider, "unknown_shipment", payload.consignmentId);
      return { outcome: "unknown_shipment" };
   }
   if (payload.invoice && payload.invoice !== shipment.merchantRef) {
      await recordWebhookOutcome(db, provider, "unknown_shipment", payload.consignmentId);
      return { outcome: "unknown_shipment" };
   }
   const webhookKey = `${payload.consignmentId}|${payload.status}|${payload.updatedAt ?? ""}`;
   // Bounded dedup search over the latest 50 webhook events — a
   // replay interleaved with newer statuses is still a duplicate,
   // not just a replay of the most recent event.
   const recentWebhooks = await db.courierShipmentEvent.findMany({
      where: { shipmentId: shipment.id, type: "WEBHOOK" },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { detail: true },
   }).catch(() => []);
   const isDuplicate = (recentWebhooks as any[]).some(
      (e) => e?.detail && typeof e.detail === "object" &&
         (e.detail as any).webhookKey === webhookKey,
   );
   if (isDuplicate) {
      // Record the duplicate delivery for sync-health visibility
      // as a system event; shipment state is NOT re-applied.
      try {
         await db.courierShipmentEvent.create({
            data: {
               shipmentId: shipment.id,
               type: "WEBHOOK_DUPLICATE",
               providerStatus: String(payload.status).slice(0, 100),
               detail: { webhookKey },
            },
         });
      } catch { /* visibility only */ }
      return { outcome: "duplicate" };
   }
   const before = shipment.shipmentState;
   const updated = await applyProviderStatus(
      db,
      shipment,
      payload.status,
      { id: null, label },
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

export interface RedxWebhookPayload {
   consignmentId: string;
   invoice: string | null;
   status: string;
   updatedAt: string | null;
}

/** Parse the documented REDX callback payload. Message text is
 * deliberately dropped — only IDs/status/timestamp are kept. */
export function parseRedxWebhook(
   body: unknown,
): RedxWebhookPayload | null {
   if (!body || typeof body !== "object" || Array.isArray(body)) return null;
   const record = body as Record<string, unknown>;
   const rawId = record.tracking_number;
   const status = record.status;
   if (
      (typeof rawId !== "string" && typeof rawId !== "number") ||
      !String(rawId).trim() ||
      typeof status !== "string" ||
      !status.trim() ||
      status.length > 100 ||
      String(rawId).trim().length > MAX_CONSIGNMENT_ID_LENGTH ||
      cappedInvoice(record.invoice_number) === undefined ||
      cappedUpdatedAt(record.timestamp) === undefined
   ) {
      return null;
   }
   return {
      consignmentId: String(rawId).trim(),
      invoice: cappedInvoice(record.invoice_number) ?? null,
      status: status.trim(),
      updatedAt: cappedUpdatedAt(record.timestamp) ?? null,
   };
}

export async function processRedxWebhook(
   payload: RedxWebhookPayload,
   db: any = prisma,
): Promise<
   | { outcome: "applied" | "duplicate" | "recorded" }
   | { outcome: "unknown_shipment" }
> {
   return processProviderWebhook(payload, "redx", "REDX webhook", db);
}
