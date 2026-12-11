import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { auditActorFromContext } from "@src/lib/audit";
import { courierRateLimit } from "@src/lib/courier/rateLimit";
import { prisma } from "@src/lib/prisma";
import {
   buildCourierActivity,
   COURIER_ACTIVITY_CATEGORIES,
} from "@src/lib/courier/activityLog";

// Deferred Batch 1: read-only courier Activity Logs.
// Admin-only, rate-limited, GET-only, bounded scans.
//
// Sources (all persisted records, strictly courier-filtered
// server-side in buildCourierActivity):
//  - CourierShipmentEvent rows (the `detail` payload column is
//    never selected);
//  - COURIER_* AuditLog rows (shipment/credential/provider/
//    webhook);
//  - ORDER AuditLog candidates: courier-summary rows (manual
//    bulk + automatic assignment) plus the latest ORDER rows,
//    classified by their courier-field diff — a single-order
//    courier change persists under a generic "Order updated"
//    summary, so the diff is the only reliable signal;
//  - SETTING AuditLog candidates: the dedicated
//    courier-automation / courier-switches entities plus the
//    latest SETTING rows, classified by whether the
//    customConfig diff changed a courier key.
// The audit `changes` column is selected ONLY for that
// classification and safe metadata extraction; it is stripped
// before the response and never returned. IP/user-agent are
// never selected. Each source scan is capped; when a cap is
// hit the response is marked truncated and `total` is a lower
// bound for the scanned window (coverage stays "partial").

const SOURCE_CAP = 1000;

const AUDIT_SELECT = {
   id: true,
   action: true,
   entityType: true,
   entityId: true,
   entityCustomId: true,
   actorLabel: true,
   summary: true,
   changes: true,
   createdAt: true,
} as const;

export async function GET(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(
      request, "courier-activity", auditActorFromContext(gate).id, 60,
   );
   if (limited) return limited;

   const params = request.nextUrl.searchParams;
   const limit = Math.min(100, Math.max(1, Number(params.get("limit")) || 20));
   const offset = Math.min(
      10_000,
      Math.max(0, Number(params.get("offset")) || 0),
   );
   const category = params.get("category");
   if (
      category &&
      category !== "all" &&
      !(COURIER_ACTIVITY_CATEGORIES as readonly string[]).includes(category)
   ) {
      return NextResponse.json(
         { error: "Unknown activity category." },
         { status: 400 },
      );
   }
   const provider = params.get("provider")?.trim().slice(0, 80) || null;
   const fromRaw = params.get("from");
   const toRaw = params.get("to");
   const from = fromRaw ? new Date(fromRaw) : null;
   const to = toRaw ? new Date(toRaw) : null;
   if (
      (from && Number.isNaN(from.getTime())) ||
      (to && Number.isNaN(to.getTime())) ||
      (from && to && from.getTime() > to.getTime())
   ) {
      return NextResponse.json(
         { error: "Invalid activity date range." },
         { status: 400 },
      );
   }
   const dateWhere =
      from || to
         ? {
              createdAt: {
                 ...(from ? { gte: from } : {}),
                 ...(to ? { lte: to } : {}),
              },
           }
         : {};

   const auditQuery = (where: Record<string, unknown>) =>
      prisma.auditLog.findMany({
         where: { ...where, ...dateWhere } as any,
         orderBy: [{ createdAt: "desc" }, { id: "desc" }],
         take: SOURCE_CAP + 1,
         select: AUDIT_SELECT,
      });

   const [events, courierAudit, orderCourier, orderLatest, settingCourier, settingLatest] =
      await Promise.all([
         prisma.courierShipmentEvent.findMany({
            where: dateWhere as any,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: SOURCE_CAP + 1,
            select: {
               id: true, type: true, providerStatus: true,
               shipmentId: true, createdAt: true,
               shipment: {
                  select: {
                     id: true, provider: true, merchantRef: true,
                     order: { select: { orderId: true } },
                  },
               },
            },
         }),
         auditQuery({
            entityType: {
               in: [
                  "COURIER_SHIPMENT",
                  "COURIER_CREDENTIAL",
                  "COURIER_PROVIDER",
                  "COURIER_WEBHOOK",
                  "COURIER_PICKUP_LOCATION",
               ],
            },
         }),
         auditQuery({
            entityType: "ORDER",
            OR: [
               { summary: { contains: "courier" } },
               { summary: { contains: "Courier" } },
            ],
         }),
         auditQuery({ entityType: "ORDER" }),
         auditQuery({
            entityType: "SETTING",
            entityId: { in: ["courier-automation", "courier-switches", "courier-reconcile"] },
         }),
         auditQuery({ entityType: "SETTING" }),
      ]);

   const sources = [
      events, courierAudit, orderCourier, orderLatest,
      settingCourier, settingLatest,
   ];
   const sourceTruncated = sources.some((s) => s.length > SOURCE_CAP);
   const auditRows = [
      ...courierAudit.slice(0, SOURCE_CAP),
      ...orderCourier.slice(0, SOURCE_CAP),
      ...orderLatest.slice(0, SOURCE_CAP),
      ...settingCourier.slice(0, SOURCE_CAP),
      ...settingLatest.slice(0, SOURCE_CAP),
   ];

   const result = buildCourierActivity({
      events: events.slice(0, SOURCE_CAP),
      auditRows,
      limit,
      offset,
      filters: {
         category,
         provider,
         from: from?.toISOString() ?? null,
         to: to?.toISOString() ?? null,
      },
      sourceTruncated,
   });
   return NextResponse.json({
      ...result,
      coverage: "partial",
   });
}
