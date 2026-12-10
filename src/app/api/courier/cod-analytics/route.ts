import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { auditActorFromContext } from "@src/lib/audit";
import { courierRateLimit } from "@src/lib/courier/rateLimit";
import {
   aggregateCodAnalytics, codRowsToCsv, recordSettlement,
   resolveDiscrepancy, correctSettlement, CodError,
   type CodFilters,
} from "@src/lib/courier/codAnalytics";

// Phase 7 COD & analytics. Admin-only (financial data + financial
// corrections). Read path derives everything from CourierShipment
// + append-only events; write path appends settlement / resolution
// / correction events with same-transaction audit. Order.status
// and live-booking switches are never touched.

const SCAN_LIMIT = 5000;

function filtersFrom(request: NextRequest): CodFilters {
   const q = request.nextUrl.searchParams;
   return {
      from: q.get("from") || undefined,
      to: q.get("to") || undefined,
      provider: q.get("provider") || undefined,
      shipmentState: q.get("shipmentState") || undefined,
      settlementStatus: q.get("settlementStatus") || undefined,
      search: q.get("search") || undefined,
   };
}

function errorResponse(err: unknown) {
   if (err instanceof CodError) {
      const status = err.code.endsWith("_NOT_FOUND") ? 404 : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
   }
   // No raw error logging: provider/DB errors can carry payload
   // fragments. The client gets a sanitized message only.
   return NextResponse.json({ error: "COD analytics request failed." }, { status: 500 });
}

export async function GET(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(
      request, "cod-analytics", auditActorFromContext(gate).id, 60,
   );
   if (limited) return limited;
   try {
      const scanned = await prisma.courierShipment.findMany({
         orderBy: { createdAt: "desc" },
         take: SCAN_LIMIT + 1,
         select: {
            id: true, provider: true, merchantRef: true,
            consignmentId: true, bookingState: true, shipmentState: true,
            codAmount: true, deliveryCharge: true, bookedAt: true,
            createdAt: true,
            order: { select: { orderId: true } },
            events: {
               select: { id: true, type: true, providerStatus: true,
                         detail: true, createdAt: true },
               orderBy: { createdAt: "asc" },
            },
         },
      });
      const scanTruncated = scanned.length > SCAN_LIMIT;
      const shipments = scanned.slice(0, SCAN_LIMIT);
      const result = aggregateCodAnalytics(shipments as any, filtersFrom(request));
      if (request.nextUrl.searchParams.get("format") === "csv") {
         return new NextResponse(
            codRowsToCsv(result.rows as any, { scanTruncated }),
            {
               headers: {
                  "Content-Type": "text/csv; charset=utf-8",
                  "Content-Disposition":
                     'attachment; filename="courier-cod-analytics.csv"',
                  "X-Scan-Truncated": scanTruncated ? "true" : "false",
               },
            },
         );
      }
      return NextResponse.json({
         ...result,
         scannedShipments: shipments.length,
         scanTruncated,
         generatedAt: new Date().toISOString(),
      });
   } catch (err) {
      return errorResponse(err);
   }
}

export async function POST(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const actor = auditActorFromContext(gate);
   try {
      const body = await request.json().catch(() => ({}));
      const shipmentId = String(body.shipmentId || "");
      if (!shipmentId)
         return NextResponse.json(
            { error: "shipmentId is required.", code: "COD_SHIPMENT_REQUIRED" },
            { status: 400 });
      switch (body.action) {
         case "record-settlement":
            return NextResponse.json(
               await recordSettlement(prisma, { ...body, shipmentId }, actor));
         case "resolve-discrepancy":
            return NextResponse.json(
               await resolveDiscrepancy(prisma, { ...body, shipmentId }, actor));
         case "correct-settlement":
            return NextResponse.json(
               await correctSettlement(prisma, { ...body, shipmentId }, actor));
         default:
            return NextResponse.json(
               { error: "action must be record-settlement, resolve-discrepancy, or correct-settlement.",
                 code: "COD_ACTION_INVALID" },
               { status: 400 });
      }
   } catch (err) {
      return errorResponse(err);
   }
}
