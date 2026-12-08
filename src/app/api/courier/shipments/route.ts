import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { serializeShipment } from "@src/lib/courier/booking";

// Shipment history for one order (Phase C1). Gate: order_update.
// Returns shipment rows + events; never credentials or tokens.

const ORDER_UPDATE_CANDIDATES = ["orders", "order", "order_update"];

export async function GET(request: NextRequest) {
   const gate = await requirePermission(request, ORDER_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;

   const orderId = request.nextUrl.searchParams.get("orderId");
   if (!orderId) {
      return NextResponse.json(
         { error: "orderId query parameter is required." },
         { status: 400 },
      );
   }
   const shipments = await prisma.courierShipment.findMany({
      where: { orderId },
      orderBy: { createdAt: "desc" },
      include: { events: { orderBy: { createdAt: "asc" } } },
   });
   return NextResponse.json({
      shipments: shipments.map(serializeShipment),
   });
}
