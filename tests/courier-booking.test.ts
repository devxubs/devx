import { describe, it, expect, vi } from "vitest";
import {
   bookShipment,
   reconcileAmbiguousShipment,
   refreshShipment,
   reconcileAmbiguousReturn,
   requestSteadfastReturn,
   retryShipment,
} from "@src/lib/courier/booking";
import { CourierApiError } from "@src/lib/courier/errors";

// Phase C1 booking service: in-memory fake Prisma enforcing the
// unique constraints the schema declares (idempotencyKey,
// activeOrderKey, provider+merchantRef), mocked provider clients.
// No real provider calls, no real bookings.

let seq = 0;
function uniqueError() {
   const err: any = new Error("Unique constraint failed");
   err.code = "P2002";
   return err;
}

function fakeDb() {
   const shipments: any[] = [];
   const events: any[] = [];
   const audits: any[] = [];
   const orders: Record<string, any> = {
      "order-1": {
         id: "order-1",
         orderId: "ORD_12",
         isDeleted: false,
         dueAmount: 880,
         customer: {
            name: "Test Customer",
            phone: "01711111111",
            address: "House 1, Road 2, Dhanmondi, Dhaka",
         },
      },
   };
   const db: any = {
      _shipments: shipments,
      _events: events,
      _audits: audits,
      _orders: orders,
      storeSetting: {
         findUnique: async () => ({ customConfig: {} }),
      },
      _providerActive: true,
      courierProvider: {
         findFirst: async ({ where }: any) =>
            db._providerActive
               ? { id: "prov-1", adapterId: where.adapterId, integrationType: "API", isActive: true, deliveryConfig: null, lastTestOk: true }
               : null,
      },
      order: {
         findUnique: async ({ where }: any) => orders[where.id] ?? null,
         update: async ({ where, data }: any) => {
            Object.assign(orders[where.id], data);
            return orders[where.id];
         },
      },
      courierShipment: {
         findUnique: async ({ where }: any) =>
            shipments.find(
               (s) =>
                  (where.id && s.id === where.id) ||
                  (where.idempotencyKey &&
                     s.idempotencyKey === where.idempotencyKey),
            ) ?? null,
         findMany: async ({ where }: any) =>
            shipments
               .filter((s) => s.orderId === where.orderId)
               .sort((a, b) => b.createdAt - a.createdAt),
         create: async ({ data }: any) => {
            if (
               shipments.some((s) => s.idempotencyKey === data.idempotencyKey)
            )
               throw uniqueError();
            if (
               data.activeOrderKey &&
               shipments.some((s) => s.activeOrderKey === data.activeOrderKey)
            )
               throw uniqueError();
            if (
               shipments.some(
                  (s) =>
                     s.provider === data.provider &&
                     s.merchantRef === data.merchantRef,
               )
            )
               throw uniqueError();
            const row = {
               id: `ship-${++seq}`,
               consignmentId: null,
               trackingCode: null,
               shipmentState: null,
               providerStatus: null,
               deliveryCharge: null,
               failureReason: null,
               bookedAt: null,
               lastSyncAt: null,
               updatedAt: new Date(Date.now() + seq),
               createdAt: new Date(Date.now() + seq),
               ...data,
            };
            shipments.push(row);
            return row;
         },
         update: async ({ where, data }: any) => {
            const row = shipments.find((s) => s.id === where.id);
            if (
               data.activeOrderKey &&
               shipments.some(
                  (s) =>
                     s.id !== where.id &&
                     s.activeOrderKey === data.activeOrderKey,
               )
            )
               throw uniqueError();
            Object.assign(row, data);
            return row;
         },
         updateMany: async ({ where, data }: any) => {
            const row = shipments.find(
               (s) =>
                  s.id === where.id &&
                  (!where.bookingState ||
                     s.bookingState === where.bookingState) &&
                  (!("shipmentState" in where) ||
                     (s.shipmentState ?? null) === where.shipmentState) &&
                  (!("updatedAt" in where) ||
                     new Date(s.updatedAt).getTime() ===
                        new Date(where.updatedAt).getTime()),
            );
            if (!row) return { count: 0 };
            if (
               data.activeOrderKey &&
               shipments.some(
                  (s) =>
                     s.id !== where.id &&
                     s.activeOrderKey === data.activeOrderKey,
               )
            )
               throw uniqueError();
            if (
               data.consignmentId &&
               shipments.some(
                  (s) =>
                     s.id !== where.id &&
                     s.provider === row.provider &&
                     s.consignmentId === data.consignmentId,
               )
            )
               throw uniqueError();
            const { attemptCount, ...rest } = data;
            Object.assign(row, rest);
            if (attemptCount?.increment)
               row.attemptCount += attemptCount.increment;
            return { count: 1 };
         },
      },
      courierShipmentEvent: {
         create: async ({ data }: any) => {
            const row = { id: `evt-${++seq}`, createdAt: new Date(), ...data };
            events.push(row);
            return row;
         },
         findFirst: async ({ where }: any) =>
            events.find(
               (e) => e.shipmentId === where.shipmentId && e.type === where.type,
            ) ?? null,
         deleteMany: async ({ where }: any) => {
            let count = 0;
            for (let i = events.length - 1; i >= 0; i--) {
               if (
                  (!where.id || events[i].id === where.id) &&
                  (!where.type || events[i].type === where.type)
               ) {
                  events.splice(i, 1);
                  count++;
               }
            }
            return { count };
         },
         updateMany: async ({ where, data }: any) => {
            let count = 0;
            for (const e of events) {
               if (
                  (!where.id || e.id === where.id) &&
                  (!where.type || e.type === where.type)
               ) {
                  Object.assign(e, data);
                  count++;
               }
            }
            return { count };
         },
      },
      auditLog: {
         create: async ({ data }: any) => {
            audits.push(data);
            return data;
         },
      },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}

const actor = { id: "user-1", label: "Admin" };
const switchesOn = {
   globalEnabled: true,
   providerEnabled: { steadfast: true, pathao: true, redx: true, ecourier: true, taratari: true },
};

function deps(db: any, client: any) {
   return {
      db,
      switches: switchesOn,
      configuredProviders: ["steadfast", "pathao"] as any, verifiedProviders: ["steadfast", "pathao"] as any,
      providerFactory: async () => client,
   };
}

function okClient(overrides: any = {}) {
   return {
      id: "steadfast",
      createConsignment: vi.fn(async () => ({
         consignmentId: "1424107",
         trackingCode: "15BAEB8A",
         deliveryCharge: null,
         providerStatus: "in_review",
         raw: {},
      })),
      getStatus: vi.fn(async () => ({
         providerStatus: "delivered",
         raw: {},
      })),
      getStatusByInvoice: vi.fn(async () => ({
         providerStatus: "pending",
         raw: {},
      })),
      createReturnRequest: vi.fn(async () => ({
         returnRequestId: "12",
         requestStatus: "pending",
         raw: {},
      })),
      ...overrides,
   };
}

const bookInput = (overrides: any = {}) => ({
   orderId: "order-1",
   provider: "steadfast" as const,
   idempotencyKey: "key-1",
   actor,
   actorIsAdmin: true,
   ...overrides,
});

describe("booking service (C1)", () => {
   it("books successfully, mirrors D3 fields, holds activeOrderKey", async () => {
      const db = fakeDb();
      const client = okClient();
      const shipment = await bookShipment(bookInput(), deps(db, client));
      expect(shipment.bookingState).toBe("BOOKED");
      expect(shipment.shipmentState).toBe("Pending");
      expect(shipment.merchantRef).toBe("ORD_12");
      expect(shipment.consignmentId).toBe("1424107");
      expect(shipment.activeOrderKey).toBe("order-1");
      expect(Number(shipment.codAmount)).toBe(880);
      const order = db._orders["order-1"];
      expect(order.courierProvider).toBe("steadfast");
      expect(order.courierConsignmentId).toBe("1424107");
      expect(order.courierTrackingCode).toBe("15BAEB8A");
      expect(client.createConsignment).toHaveBeenCalledTimes(1);
      const sent = client.createConsignment.mock.calls[0][0];
      expect(sent.invoice).toBe("ORD_12");
      expect(sent.codAmount).toBe(880);
      expect(db._events.map((e: any) => e.type)).toContain("BOOKED");
      expect(db._audits.length).toBeGreaterThan(0);
   });

   it("repeated idempotency key returns original, no second provider call", async () => {
      const db = fakeDb();
      const client = okClient();
      const first = await bookShipment(bookInput(), deps(db, client));
      const second = await bookShipment(bookInput(), deps(db, client));
      expect(second.id).toBe(first.id);
      expect(client.createConsignment).toHaveBeenCalledTimes(1);
      expect(db._shipments).toHaveLength(1);
   });

   it("second active booking for same order is rejected", async () => {
      const db = fakeDb();
      const client = okClient();
      await bookShipment(bookInput(), deps(db, client));
      await expect(
         bookShipment(bookInput({ idempotencyKey: "key-2" }), deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_ALREADY_ACTIVE" });
      expect(client.createConsignment).toHaveBeenCalledTimes(1);
   });

   it("disabled switches reject before any shipment row", async () => {
      const db = fakeDb();
      const client = okClient();
      await expect(
         bookShipment(bookInput(), {
            ...deps(db, client),
            switches: {
               globalEnabled: false,
               providerEnabled: { steadfast: true, pathao: true, redx: true, ecourier: true, taratari: true },
            },
         }),
      ).rejects.toMatchObject({ code: "COURIER_BOOKING_DISABLED" });
      expect(db._shipments).toHaveLength(0);
      expect(client.createConsignment).not.toHaveBeenCalled();
   });

   it("definitive rejection -> FAILED, key released, retry same row/ref", async () => {
      const db = fakeDb();
      let calls = 0;
      const client = okClient({
         createConsignment: vi.fn(async () => {
            calls++;
            if (calls === 1)
               throw new CourierApiError(
                  "steadfast",
                  400,
                  "rejected",
                  "provider_rejected",
               );
            return {
               consignmentId: "999",
               trackingCode: "TC999",
               deliveryCharge: null,
               providerStatus: "in_review",
               raw: {},
            };
         }),
      });
      const failed = await bookShipment(bookInput(), deps(db, client));
      expect(failed.bookingState).toBe("FAILED");
      expect(failed.activeOrderKey).toBeNull();
      const retried = await retryShipment(failed.id, actor, deps(db, client));
      expect(retried.id).toBe(failed.id);
      expect(retried.merchantRef).toBe("ORD_12");
      expect(retried.bookingState).toBe("BOOKED");
      expect(retried.attemptCount).toBe(2);
      expect(retried.activeOrderKey).toBe("order-1");
   });

   it("ambiguous timeout stays BOOKING, retry blocked, reconcile adopts", async () => {
      const db = fakeDb();
      const client = okClient({
         id: "pathao",
         createConsignment: vi.fn(async () => {
            throw new CourierApiError("pathao", null, "timed out", "timeout");
         }),
      });
      const shipment = await bookShipment(
         bookInput({ provider: "pathao" }),
         deps(db, client),
      );
      expect(shipment.bookingState).toBe("BOOKING");
      expect(shipment.activeOrderKey).toBe("order-1");
      await expect(
         retryShipment(shipment.id, actor, deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_RETRY_NOT_ELIGIBLE" });
      await expect(
         reconcileAmbiguousShipment(
            shipment.id,
            actor,
            { kind: "auto" },
            deps(db, client),
         ),
      ).rejects.toMatchObject({ code: "COURIER_RECONCILE_MANUAL_REQUIRED" });
      const adopted = await reconcileAmbiguousShipment(
         shipment.id,
         actor,
         { kind: "panel_confirmed_exists", consignmentId: "PTH123" },
         deps(db, client),
      );
      expect(adopted.bookingState).toBe("BOOKED");
      expect(adopted.consignmentId).toBe("PTH123");
   });

   it("panel-confirmed missing -> FAILED, retry then allowed", async () => {
      const db = fakeDb();
      const client = okClient({
         id: "pathao",
         createConsignment: vi.fn(async () => {
            throw new CourierApiError("pathao", null, "reset", "network");
         }),
      });
      const shipment = await bookShipment(
         bookInput({ provider: "pathao" }),
         deps(db, client),
      );
      const cleared = await reconcileAmbiguousShipment(
         shipment.id,
         actor,
         { kind: "panel_confirmed_missing" },
         deps(db, client),
      );
      expect(cleared.bookingState).toBe("FAILED");
      expect(cleared.activeOrderKey).toBeNull();
   });

   it("refresh to Delivered releases key; rebook needs admin confirmation", async () => {
      const db = fakeDb();
      let n = 0;
      const client = okClient({
         createConsignment: vi.fn(async () => ({
            consignmentId: `C${++n}`,
            trackingCode: `T${n}`,
            deliveryCharge: null,
            providerStatus: "in_review",
            raw: {},
         })),
      });
      const shipment = await bookShipment(bookInput(), deps(db, client));
      const refreshed = await refreshShipment(
         shipment.id,
         actor,
         deps(db, client),
      );
      expect(refreshed.shipmentState).toBe("Delivered");
      expect(refreshed.activeOrderKey).toBeNull();
      await expect(
         bookShipment(
            bookInput({ idempotencyKey: "key-2", actorIsAdmin: false }),
            deps(db, client),
         ),
      ).rejects.toMatchObject({
         code: "COURIER_DELIVERED_REBOOK_CONFIRMATION_REQUIRED",
      });
      const rebooked = await bookShipment(
         bookInput({ idempotencyKey: "key-3", adminConfirmedRebook: true }),
         deps(db, client),
      );
      expect(rebooked.merchantRef).toBe("ORD_12-R2");
      expect(db._shipments).toHaveLength(2);
   });

   it("return request records event only, never cancels", async () => {
      const db = fakeDb();
      const client = okClient();
      const shipment = await bookShipment(bookInput(), deps(db, client));
      await expect(
         requestSteadfastReturn(shipment.id, "  ", actor, deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_RETURN_REASON_REQUIRED" });
      const result = await requestSteadfastReturn(
         shipment.id,
         "Customer refused",
         actor,
         deps(db, client),
      );
      expect(result.shipmentState).toBe("Pending");
      expect(result.activeOrderKey).toBe("order-1");
      expect(result.returnRequest.returnRequestId).toBe("12");
      expect(db._events.map((e: any) => e.type)).toContain("RETURN_REQUESTED");
   });

   it("validation: bad phone and Pathao weight bounds", async () => {
      const db = fakeDb();
      db._orders["order-1"].customer.phone = "123";
      await expect(
         bookShipment(bookInput(), deps(db, okClient())),
      ).rejects.toMatchObject({ code: "COURIER_ORDER_INCOMPLETE" });
      const db2 = fakeDb();
      await expect(
         bookShipment(
            bookInput({ provider: "pathao", weightKg: 20 }),
            deps(db2, okClient({ id: "pathao" })),
         ),
      ).rejects.toMatchObject({ code: "COURIER_WEIGHT_INVALID" });
      expect(db2._shipments).toHaveLength(0);
   });
});

describe("C1 fix pass (H1-H3, M1-M6)", () => {
   it("H1: invalid/incomplete 200 create response stays ambiguous, lock held", async () => {
      const db = fakeDb();
      const client = okClient({
         createConsignment: vi.fn(async () => {
            throw new CourierApiError(
               "steadfast",
               200,
               "no consignment_id",
               "invalid_response",
            );
         }),
      });
      const shipment = await bookShipment(bookInput(), deps(db, client));
      expect(shipment.bookingState).toBe("BOOKING");
      expect(shipment.activeOrderKey).toBe("order-1");
      await expect(
         retryShipment(shipment.id, actor, deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_RETRY_NOT_ELIGIBLE" });
   });

   it("H1: unknown post-send error stays ambiguous", async () => {
      const db = fakeDb();
      const client = okClient({
         createConsignment: vi.fn(async () => {
            throw new Error("socket exploded");
         }),
      });
      const shipment = await bookShipment(bookInput(), deps(db, client));
      expect(shipment.bookingState).toBe("BOOKING");
      expect(shipment.activeOrderKey).toBe("order-1");
   });

   it("H2: Steadfast Not Found is advisory only; staff confirmation required", async () => {
      const db = fakeDb();
      const client = okClient({
         createConsignment: vi.fn(async () => {
            throw new CourierApiError("steadfast", null, "t", "timeout");
         }),
         getStatusByInvoice: vi.fn(async () => {
            throw new CourierApiError(
               "steadfast",
               404,
               "not found",
               "provider_rejected",
            );
         }),
      });
      const shipment = await bookShipment(bookInput(), deps(db, client));
      await expect(
         reconcileAmbiguousShipment(
            shipment.id,
            actor,
            { kind: "auto" },
            deps(db, client),
         ),
      ).rejects.toMatchObject({ code: "COURIER_RECONCILE_CONFIRM_REQUIRED" });
      const row = db._shipments[0];
      expect(row.bookingState).toBe("BOOKING");
      expect(row.activeOrderKey).toBe("order-1");
      const cleared = await reconcileAmbiguousShipment(
         shipment.id,
         actor,
         { kind: "panel_confirmed_missing" },
         deps(db, client),
      );
      expect(cleared.bookingState).toBe("FAILED");
      expect(cleared.activeOrderKey).toBeNull();
   });

   it("H3: reconcile-during-booking cannot resurrect terminal shipment", async () => {
      const db = fakeDb();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const client = okClient({
         createConsignment: vi.fn(async () => {
            await gate;
            return {
               consignmentId: "111",
               trackingCode: "T111",
               deliveryCharge: null,
               providerStatus: "in_review",
               raw: {},
            };
         }),
      });
      const booking = bookShipment(bookInput(), deps(db, client));
      // Wait until the BOOKING row exists, then reconcile it away.
      await vi.waitFor(() => expect(db._shipments).toHaveLength(1));
      const shipmentId = db._shipments[0].id;
      await reconcileAmbiguousShipment(
         shipmentId,
         actor,
         { kind: "panel_confirmed_missing" },
         deps(db, client),
      );
      release();
      await expect(booking).rejects.toMatchObject({
         code: "COURIER_STATE_CONFLICT",
      });
      expect(db._shipments[0].bookingState).toBe("FAILED");
      expect(db._shipments[0].consignmentId).toBeNull();
   });

   it("H3: stale refresh cannot regress a terminal state", async () => {
      const db = fakeDb();
      const client = okClient();
      const shipment = await bookShipment(bookInput(), deps(db, client));
      await refreshShipment(shipment.id, actor, deps(db, client)); // Delivered
      expect(db._shipments[0].shipmentState).toBe("Delivered");
      // Stale read (Pending) applying an older status must conflict.
      const { applyProviderStatus } = await import(
         "@src/lib/courier/booking"
      );
      await expect(
         applyProviderStatus(
            db,
            { ...shipment, shipmentState: "Pending" },
            "pending",
            actor,
            "SYNC",
         ),
      ).rejects.toMatchObject({ code: "COURIER_STATE_CONFLICT" });
      expect(db._shipments[0].shipmentState).toBe("Delivered");
   });

   it("M1: idempotency key bound to order and provider", async () => {
      const db = fakeDb();
      const client = okClient();
      await bookShipment(bookInput(), deps(db, client));
      await expect(
         bookShipment(
            bookInput({ provider: "pathao" }),
            deps(db, okClient({ id: "pathao" })),
         ),
      ).rejects.toMatchObject({ code: "COURIER_IDEMPOTENCY_KEY_MISMATCH" });
   });

   it("M2: retry preserves original persisted COD", async () => {
      const db = fakeDb();
      let calls = 0;
      const sentCods: number[] = [];
      const client = okClient({
         createConsignment: vi.fn(async (input: any) => {
            calls++;
            sentCods.push(input.codAmount);
            if (calls === 1)
               throw new CourierApiError(
                  "steadfast",
                  400,
                  "rejected",
                  "provider_rejected",
               );
            return {
               consignmentId: "222",
               trackingCode: "T222",
               deliveryCharge: null,
               providerStatus: "in_review",
               raw: {},
            };
         }),
      });
      const failed = await bookShipment(bookInput(), deps(db, client));
      db._orders["order-1"].dueAmount = 500; // payment edited after failure
      await retryShipment(failed.id, actor, deps(db, client));
      expect(sentCods).toEqual([880, 880]);
   });

   it("M4+M6: duplicate return request blocked; disabled switches reject", async () => {
      const db = fakeDb();
      const client = okClient();
      const shipment = await bookShipment(bookInput(), deps(db, client));
      await requestSteadfastReturn(
         shipment.id,
         "Customer refused",
         actor,
         deps(db, client),
      );
      await expect(
         requestSteadfastReturn(
            shipment.id,
            "Again",
            actor,
            deps(db, client),
         ),
      ).rejects.toMatchObject({ code: "COURIER_RETURN_ALREADY_REQUESTED" });
      expect(client.createReturnRequest).toHaveBeenCalledTimes(1);

      const db2 = fakeDb();
      const shipment2 = await bookShipment(bookInput(), deps(db2, client));
      await expect(
         requestSteadfastReturn(shipment2.id, "Refused", actor, {
            ...deps(db2, client),
            switches: {
               globalEnabled: false,
               providerEnabled: { steadfast: true, pathao: true, redx: true, ecourier: true, taratari: true },
            },
         }),
      ).rejects.toMatchObject({ code: "COURIER_BOOKING_DISABLED" });
   });

   it("Wave A: concurrent return requests — one provider call, one RETURN_REQUESTED", async () => {
      const db = fakeDb();
      const client = okClient({
         createReturnRequest: vi.fn(async () => {
            await new Promise((r) => setTimeout(r, 30));
            return { returnRequestId: "99", requestStatus: "pending", raw: {} };
         }),
      });
      const shipment = await bookShipment(bookInput(), deps(db, client));
      const results = await Promise.allSettled([
         requestSteadfastReturn(shipment.id, "Refused", actor, deps(db, client)),
         requestSteadfastReturn(shipment.id, "Refused", actor, deps(db, client)),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find((r) => r.status === "rejected") as any;
      expect(rejected.reason).toMatchObject({
         code: "COURIER_RETURN_ALREADY_REQUESTED",
      });
      expect(client.createReturnRequest).toHaveBeenCalledTimes(1);
      expect(
         db._events.filter((e: any) => e.type === "RETURN_REQUESTED"),
      ).toHaveLength(1);
      expect(
         db._events.filter((e: any) => e.type === "RETURN_REQUEST_CLAIMED"),
      ).toHaveLength(0);
   });

   it("Phase2 M2: benign shipment touch before claim is not ALREADY_REQUESTED", async () => {
      const db = fakeDb();
      const client = okClient();
      const shipment = await bookShipment(bookInput(), deps(db, client));
      // Simulate a status refresh touching updatedAt between the
      // initial read and the claim CAS.
      const origFind = db.courierShipment.findUnique;
      let first = true;
      db.courierShipment.findUnique = async (args: any) => {
         const row = await origFind(args);
         if (first && row) {
            first = false;
            const snapshot = { ...row };
            row.updatedAt = new Date(new Date(row.updatedAt).getTime() + 5000);
            return snapshot;
         }
         return row;
      };
      const result = await requestSteadfastReturn(
         shipment.id, "Refused", actor, deps(db, client),
      );
      expect(result.returnRequest).toBeTruthy();
      expect(client.createReturnRequest).toHaveBeenCalledTimes(1);
      expect(db._events.filter((e: any) => e.type === "RETURN_REQUESTED")).toHaveLength(1);
   });

   it("Phase2 M3: ambiguous return failure blocks blind retry until panel confirmation", async () => {
      const db = fakeDb();
      const client = okClient({
         createReturnRequest: vi.fn(async () => {
            throw new CourierApiError("steadfast", null, "t", "timeout");
         }),
      });
      const shipment = await bookShipment(bookInput(), deps(db, client));
      await expect(
         requestSteadfastReturn(shipment.id, "Refused", actor, deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_RETURN_AMBIGUOUS" });
      expect(db._events.filter((e: any) => e.type === "RETURN_REQUEST_AMBIGUOUS")).toHaveLength(1);
      expect(db._events.filter((e: any) => e.type === "RETURN_REQUEST_CLAIMED")).toHaveLength(0);
      // Blind retry blocked, provider not called again.
      await expect(
         requestSteadfastReturn(shipment.id, "Refused", actor, deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_RETURN_AMBIGUOUS" });
      expect(client.createReturnRequest).toHaveBeenCalledTimes(1);
      // Panel confirms it WAS requested -> RETURN_REQUESTED.
      await reconcileAmbiguousReturn(shipment.id, "panel_confirmed_exists", actor, deps(db, client));
      expect(db._events.filter((e: any) => e.type === "RETURN_REQUESTED")).toHaveLength(1);
      await expect(
         requestSteadfastReturn(shipment.id, "Again", actor, deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_RETURN_ALREADY_REQUESTED" });
   });

   it("Phase2 M3: panel-confirmed-missing clears ambiguity; definite rejection releases claim", async () => {
      const db = fakeDb();
      let calls = 0;
      const client = okClient({
         createReturnRequest: vi.fn(async () => {
            calls++;
            if (calls === 1) throw new CourierApiError("steadfast", null, "n", "network");
            if (calls === 2) throw new CourierApiError("steadfast", 400, "rejected", "provider_rejected");
            return { returnRequestId: "100", requestStatus: "pending", raw: {} };
         }),
      });
      const shipment = await bookShipment(bookInput(), deps(db, client));
      await expect(
         requestSteadfastReturn(shipment.id, "Refused", actor, deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_RETURN_AMBIGUOUS" });
      await reconcileAmbiguousReturn(shipment.id, "panel_confirmed_missing", actor, deps(db, client));
      expect(db._events.filter((e: any) => e.type === "RETURN_REQUEST_AMBIGUOUS")).toHaveLength(0);
      // Definite rejection: claim released, retry allowed.
      await expect(
         requestSteadfastReturn(shipment.id, "Refused", actor, deps(db, client)),
      ).rejects.toMatchObject({ code: "COURIER_API_ERROR" });
      expect(db._events.filter((e: any) => e.type === "RETURN_REQUEST_CLAIMED")).toHaveLength(0);
      const ok = await requestSteadfastReturn(shipment.id, "Refused", actor, deps(db, client));
      expect(ok.returnRequest.returnRequestId).toBe("100");
      expect(calls).toBe(3);
   });

   it("M5: consignment ID unique conflict maps to conflict error", async () => {
      const db = fakeDb();
      const client = okClient();
      await bookShipment(bookInput(), deps(db, client)); // consignment 1424107
      // Second order, ambiguous booking, adopt same consignment ID.
      db._orders["order-2"] = {
         ...db._orders["order-1"],
         id: "order-2",
         orderId: "ORD_13",
      };
      const ambiguous = okClient({
         createConsignment: vi.fn(async () => {
            throw new CourierApiError("steadfast", null, "t", "timeout");
         }),
      });
      const second = await bookShipment(
         bookInput({ orderId: "order-2", idempotencyKey: "key-2" }),
         deps(db, ambiguous),
      );
      await expect(
         reconcileAmbiguousShipment(
            second.id,
            actor,
            { kind: "panel_confirmed_exists", consignmentId: "1424107" },
            deps(db, ambiguous),
         ),
      ).rejects.toMatchObject({ code: "COURIER_CONSIGNMENT_CONFLICT" });
   });
});
