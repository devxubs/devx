import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { serializeShipment } from "@src/lib/courier/booking";
import { enrichShipment, filterShipments } from "@src/lib/courier/shipmentView";

// Shipment history for one order, or filtered shipment list /
// exception queue (Phase 5 Batch B). Gate: order_update.
// Historical shipments stay visible for every provider value;
// active selection restrictions live in the selectors, not here.
// Never credentials or tokens.

const ORDER_UPDATE_CANDIDATES = ["orders", "order", "order_update"];

async function providerTemplates() {
   try {
      const rows = await prisma.courierProvider.findMany({
         where: { adapterId: { not: null } },
         select: { adapterId: true, trackingEnabled: true, trackingUrlTemplate: true },
      });
      return new Map(rows.map((r: any) => [r.adapterId, r]));
   } catch {
      return new Map();
   }
}

function enrichAll(shipments: any[], templates: Map<any, any>) {
   return shipments.map((s) =>
      serializeShipment(enrichShipment(s, templates.get(s.provider) ?? null)));
}

export async function GET(request: NextRequest) {
   const gate = await requirePermission(request, ORDER_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;
   const params = request.nextUrl.searchParams;
   const orderId = params.get("orderId");
   const templates = await providerTemplates();

   if (orderId) {
      const rows = await prisma.courierShipment.findMany({
         where: { orderId },
         orderBy: { createdAt: "desc" },
         take: 1001,
         include: { events: { orderBy: { createdAt: "asc" } } },
      });
      return NextResponse.json({
         shipments: enrichAll(rows.slice(0, 1000), templates),
         scanTruncated: rows.length > 1000,
         scannedShipments: Math.min(rows.length, 1000),
      });
   }

   const limit = Math.min(200, Math.max(1, Number(params.get("limit")) || 100));
   const offset = Math.max(0, Number(params.get("offset")) || 0);
   const where: any = {};
   if (params.get("provider")) where.provider = params.get("provider");
   if (params.get("bookingState")) where.bookingState = params.get("bookingState");
   if (params.get("shipmentState")) where.shipmentState = params.get("shipmentState");
   const dateFrom = params.get("dateFrom");
   const dateTo = params.get("dateTo");
   if (dateFrom || dateTo) {
      where.createdAt = {
         ...(dateFrom && !Number.isNaN(Date.parse(dateFrom)) ? { gte: new Date(dateFrom) } : {}),
         ...(dateTo && !Number.isNaN(Date.parse(dateTo)) ? { lte: new Date(dateTo) } : {}),
      };
   }
   // Bounded scan, then pure filtering for exception/sync/search
   // (stale is time-derived, not a stored column).
   const scannedRows = await prisma.courierShipment.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 1001,
      include: {
         events: { orderBy: { createdAt: "asc" } },
         order: { select: { id: true, orderId: true } },
      },
   });
   const scanTruncated = scannedRows.length > 1000;
   const rows = scannedRows.slice(0, 1000);
   const filtered = filterShipments(rows, {
      exceptionOnly: params.get("exception") === "1" || params.get("exception") === "true",
      syncState: params.get("syncState"),
      search: params.get("search"),
   });
   const page = filtered.slice(offset, offset + limit);
   return NextResponse.json({
      shipments: enrichAll(page, templates),
      total: filtered.length,
      limit,
      offset,
      exceptionCount: filterShipments(rows, { exceptionOnly: true }).length,
      scanTruncated,
      scannedShipments: rows.length,
   });
}
