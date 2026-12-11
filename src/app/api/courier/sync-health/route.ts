import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { courierRateLimit } from "@src/lib/courier/rateLimit";
import { prisma } from "@src/lib/prisma";
import { getAllProviderHealth } from "@src/lib/courier/credentials";
import {
   buildSyncHealth,
   deriveLastCronRun,
   webhookDeadLetters,
   type SyncProviderId,
   type WebhookAuditEntry,
} from "@src/lib/courier/syncHealth";

// Courier sync health (Phase 5 Batch C). Admin-only, derived
// entirely from existing shipment/event/audit records — no
// fabricated indicators, no credentials/tokens/payloads.
// Bounded scan (latest 2000 shipments) like the Batch B list.

export async function GET(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(
      request, "sync-health", auditActorFromContext(gate).id, 60,
   );
   if (limited) return limited;

   const [scannedShipments, health, scannedAuditRows, reconcileRows] = await Promise.all([
      prisma.courierShipment.findMany({
         orderBy: { createdAt: "desc" },
         take: 2001,
         select: {
            id: true, provider: true, bookingState: true,
            shipmentState: true, lastSyncAt: true, createdAt: true,
            events: {
               select: { id: true, type: true, createdAt: true, detail: true },
               orderBy: { createdAt: "asc" },
            },
         },
      }),
      getAllProviderHealth().catch(() => []),
      prisma.auditLog.findMany({
         where: { entityType: "COURIER_WEBHOOK" },
         orderBy: { createdAt: "desc" },
         take: 201,
         select: {
            entityId: true, entityCustomId: true,
            changes: true, createdAt: true,
         },
      }).catch(() => []),
      prisma.auditLog.findMany({
         where: { entityType: "SETTING", entityId: "courier-reconcile" },
         orderBy: { createdAt: "desc" },
         take: 5,
         select: { changes: true, createdAt: true },
      }).catch(() => []),
   ]);

   const scanTruncated =
      scannedShipments.length > 2000 || scannedAuditRows.length > 200;
   const shipments = scannedShipments.slice(0, 2000);
   const auditRows = scannedAuditRows.slice(0, 200);
   const configured: Partial<Record<SyncProviderId, boolean>> = {};
   for (const entry of health as any[]) {
      configured[entry.provider as SyncProviderId] =
         entry.effectiveConfigured === true;
   }
   const webhookAudit: WebhookAuditEntry[] = (auditRows as any[]).map((row) => ({
      provider: String(row.entityId),
      outcome: String((row.changes as any)?.outcome || "processing_failed"),
      consignmentId: row.entityCustomId ?? null,
      createdAt: new Date(row.createdAt).toISOString(),
   }));

   return NextResponse.json({
      providers: buildSyncHealth({
         shipments,
         configured,
         webhookConfigured: {
            steadfast: Boolean(process.env.STEADFAST_WEBHOOK_TOKEN?.trim()),
            redx: Boolean(process.env.REDX_WEBHOOK_TOKEN?.trim()),
         },
         webhookAudit,
      }),
      deadLetters: webhookDeadLetters(webhookAudit),
      // Presence of the secret only — deployment of the external
      // scheduler itself cannot be verified from inside the app
      // and is never claimed here.
      cronSecretConfigured: Boolean(process.env.CRON_SECRET?.trim()),
      lastCronRun: deriveLastCronRun(reconcileRows as any[]),
      scannedShipments: shipments.length,
      scanTruncated,
      generatedAt: new Date().toISOString(),
   });
}
