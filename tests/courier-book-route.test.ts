import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// C1 fix pass: route-level authorization for booking endpoints.
// Auth and the booking service are mocked; route logic is real.

const requirePermission = vi.fn();
const bookShipment = vi.fn();
const retryShipment = vi.fn();

vi.mock("@src/lib/auth", () => ({
   requirePermission: (...args: any[]) => requirePermission(...args),
}));
vi.mock("@src/lib/courier/booking", () => ({
   bookShipment: (...args: any[]) => bookShipment(...args),
   retryShipment: (...args: any[]) => retryShipment(...args),
   refreshShipment: vi.fn(),
   reconcileAmbiguousShipment: vi.fn(),
   requestSteadfastReturn: vi.fn(),
   serializeShipment: (s: any) => s,
}));
vi.mock("@src/lib/prisma", () => ({
   prisma: { courierShipment: { findUnique: vi.fn(), findMany: vi.fn() } },
}));

import { POST as bookPOST } from "@src/app/api/courier/book/route";
import { POST as actionPOST } from "@src/app/api/courier/shipments/[id]/route";

const denied = NextResponse.json({ error: "denied" }, { status: 403 });
const staff = {
   userId: "user-1",
   email: "staff@example.com",
   isAdmin: false,
   session: { id: "user-1", name: "Staff" },
};

function bookRequest(body: any) {
   return new NextRequest("http://localhost/api/courier/book", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
   });
}

beforeEach(() => {
   vi.clearAllMocks();
});

describe("POST /api/courier/book authorization", () => {
   it("denies without order_update, service never called", async () => {
      requirePermission.mockResolvedValue(denied);
      const res = await bookPOST(
         bookRequest({
            orderId: "order-1",
            provider: "steadfast",
            idempotencyKey: "k1",
         }),
      );
      expect(res.status).toBe(403);
      expect(bookShipment).not.toHaveBeenCalled();
      expect(requirePermission).toHaveBeenCalledWith(expect.anything(), [
         "orders",
         "order",
         "order_update",
      ]);
   });

   it("staff actorIsAdmin=false reaches service; mismatch maps to 409", async () => {
      requirePermission.mockResolvedValue(staff);
      const err: any = new Error("mismatch");
      err.code = "COURIER_IDEMPOTENCY_KEY_MISMATCH";
      bookShipment.mockRejectedValue(err);
      const res = await bookPOST(
         bookRequest({
            orderId: "order-1",
            provider: "steadfast",
            idempotencyKey: "k1",
            adminConfirmedRebook: true,
         }),
      );
      expect(res.status).toBe(409);
      expect(bookShipment.mock.calls[0][0].actorIsAdmin).toBe(false);
   });

   it("rejects invalid provider before service call", async () => {
      requirePermission.mockResolvedValue(staff);
      const res = await bookPOST(
         bookRequest({ orderId: "o", provider: "paperfly", idempotencyKey: "k" }),
      );
      expect(res.status).toBe(400);
      expect(bookShipment).not.toHaveBeenCalled();
   });
});

describe("POST /api/courier/shipments/[id] authorization", () => {
   it("denies actions without order_update", async () => {
      requirePermission.mockResolvedValue(denied);
      const req = new NextRequest(
         "http://localhost/api/courier/shipments/ship-1",
         {
            method: "POST",
            body: JSON.stringify({ action: "retry" }),
            headers: { "Content-Type": "application/json" },
         },
      );
      const res = await actionPOST(req, {
         params: Promise.resolve({ id: "ship-1" }),
      });
      expect(res.status).toBe(403);
      expect(retryShipment).not.toHaveBeenCalled();
   });
});
