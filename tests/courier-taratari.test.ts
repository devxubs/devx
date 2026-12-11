import { describe, it, expect, vi } from "vitest";
import {
   createTaratariProvider,
   parseTaratariAreasResponse,
   parseTaratariBalanceResponse,
   parseTaratariCreateResponse,
   verifyTaratariCredentials,
} from "@src/lib/courier/taratari";
import {
   COURIER_PROVIDER_CAPABILITIES,
   getTaratariConfig,
   isProviderBookable,
   resolveBookingSwitches,
} from "@src/lib/courier/config";
import {
   validateCourierBaseUrl,
   validateCourierRequestUrl,
} from "@src/lib/courier/baseUrl";
import { mapToShipmentState } from "@src/lib/courier/statusMap";
import {
   SENSITIVE_CREDENTIAL_KEYS,
   getStoredCredentialValues,
   resolveProviderConfig,
   saveProviderCredentials,
} from "@src/lib/courier/credentials";
import {
   bookShipment,
   cancelShipment,
   isAmbiguousBookingError,
   reconcileActiveShipments,
   refreshShipment,
   requestSteadfastReturn,
   retryShipment,
} from "@src/lib/courier/booking";
import { CourierNotImplementedError } from "@src/lib/courier/errors";

// Taratari Express create-only adapter — hermetic only, injected
// transport, documented contracts from
// docs.taratariexpress.com.bd (read 2026-12-10). No sandbox is
// documented; nothing here claims live verification.

const config = {
   apiKey: "test-api-key",
   secretKey: "test-secret-key",
   baseUrl: "https://taratariexpress.com.bd/api/v1",
};

function jsonResponse(body: any, status = 200) {
   return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
      json: async () => body,
   };
}

function stubFetch(handler: (url: string, init: any) => any) {
   const calls: { url: string; init: any }[] = [];
   const fetchImpl = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return handler(url, init);
   });
   return { fetchImpl: fetchImpl as any, calls };
}

const CREATE_OK = {
   status: true,
   results: [
      {
         index: 0,
         status: true,
         message: "Parcel created",
         tracking_id: "TT123456",
         delivery_charge: 60,
         cod_charge: 9,
         total_delivery_charge: 69,
         current_payable: 811,
         vat_amount: 0,
         exchange: false,
      },
   ],
};

describe("Taratari config + allowlist", () => {
   it("env config requires both keys, defaults to official base", () => {
      expect(getTaratariConfig({})).toBeNull();
      expect(
         getTaratariConfig({ TARATARI_API_KEY: "k" }),
      ).toBeNull();
      expect(
         getTaratariConfig({
            TARATARI_API_KEY: "k",
            TARATARI_SECRET_KEY: "s",
         }),
      ).toEqual({
         apiKey: "k",
         secretKey: "s",
         baseUrl: "https://taratariexpress.com.bd/api/v1",
      });
   });

   it("exact host + /api/v1 only; subdomains/http/other paths rejected", () => {
      expect(
         validateCourierBaseUrl(
            "taratari",
            "https://taratariexpress.com.bd/api/v1",
         ).ok,
      ).toBe(true);
      expect(
         validateCourierBaseUrl(
            "taratari",
            "https://taratariexpress.com.bd.evil.com/api/v1",
         ).ok,
      ).toBe(false);
      expect(
         validateCourierBaseUrl(
            "taratari",
            "https://docs.taratariexpress.com.bd/api/v1",
         ).ok,
      ).toBe(false);
      expect(
         validateCourierBaseUrl(
            "taratari",
            "http://taratariexpress.com.bd/api/v1",
         ).ok,
      ).toBe(false);
      expect(
         validateCourierBaseUrl(
            "taratari",
            "https://taratariexpress.com.bd/api/v2",
         ).ok,
      ).toBe(false);
      expect(
         validateCourierBaseUrl(
            "taratari",
            "https://taratariexpress.com.bd/api/v1?x=1",
         ).ok,
      ).toBe(false);
      expect(
         validateCourierRequestUrl(
            "taratari",
            "https://taratariexpress.com.bd/api/v1/create-parcel-bulk",
         ).ok,
      ).toBe(true);
      expect(
         validateCourierRequestUrl(
            "taratari",
            "https://taratariexpress.com.bd/other/create-parcel-bulk",
         ).ok,
      ).toBe(false);
   });

   it("booking switch defaults OFF; status sync honestly unimplemented", () => {
      const off = resolveBookingSwitches({});
      expect(off.providerEnabled.taratari).toBe(false);
      expect(isProviderBookable("taratari", true, off)).toBe(false);
      const on = resolveBookingSwitches({
         courierLiveBookingEnabled: true,
         courierBookingEnabledTaratari: true,
      });
      expect(isProviderBookable("taratari", true, on, true)).toBe(true);
      expect(isProviderBookable("taratari", false, on)).toBe(false);
      expect(COURIER_PROVIDER_CAPABILITIES.taratari).toEqual({
         testSupported: true,
         bookingImplemented: true,
         statusSyncImplemented: false,
      });
   });

   it("both credential keys are sensitive (never revealed)", () => {
      expect(SENSITIVE_CREDENTIAL_KEYS.has("TARATARI_API_KEY")).toBe(true);
      expect(SENSITIVE_CREDENTIAL_KEYS.has("TARATARI_SECRET_KEY")).toBe(
         true,
      );
   });
});

describe("Taratari adapter (documented contracts, create-only)", () => {
   it("capabilities: create/area/test only; no cancel/return/charge methods", () => {
      const p: any = createTaratariProvider(null);
      expect(p.capabilities).toEqual({
         createBooking: true,
         tracking: false,
         cancelShipment: false,
         returnRequest: false,
         areaLookup: true,
         deliveryCharge: false,
         connectionTest: true,
      });
      expect("cancelShipment" in p).toBe(false);
      expect("requestReturn" in p).toBe(false);
      expect("calculateDeliveryCharge" in p).toBe(false);
   });

   it("getStatus throws CourierNotImplementedError, never fakes, no network", async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse({}));
      const p = createTaratariProvider(config, fetchImpl);
      const err: any = await p.getStatus("TT123456").catch((e) => e);
      expect(err).toBeInstanceOf(CourierNotImplementedError);
      expect(err.code).toBe("COURIER_NOT_IMPLEMENTED");
      expect(err.message).toMatch(/no documented tracking\/status API/i);
      expect(err.message).toMatch(/stays active until.*manual/i);
      expect(calls).toHaveLength(0);
      // No status vocabulary exists to map, ever.
      expect(mapToShipmentState("taratari", "delivered")).toBeNull();
      expect(mapToShipmentState("taratari", "Pending")).toBeNull();
   });

   it("connection test uses GET /get-balance with Api-Key + Secret-Key headers", async () => {
      const { fetchImpl, calls } = stubFetch(() =>
         jsonResponse({ status: true, current_balance: "1250.50" }),
      );
      await verifyTaratariCredentials(config, fetchImpl);
      expect(calls[0].url).toBe(
         "https://taratariexpress.com.bd/api/v1/get-balance",
      );
      expect(calls[0].init.method).toBe("GET");
      expect(calls[0].init.headers["Api-Key"]).toBe("test-api-key");
      expect(calls[0].init.headers["Secret-Key"]).toBe("test-secret-key");

      const p = createTaratariProvider(config, fetchImpl);
      await expect(p.testConnection()).resolves.toEqual({ ok: true });
      await expect(p.getBalance()).resolves.toBe(1250.5);
      expect(parseTaratariBalanceResponse({ status: true, current_balance: "0" })).toBe(0);
      expect(() =>
         parseTaratariBalanceResponse({ status: false, message: "bad keys" }),
      ).toThrow(/balance check failed: bad keys/i);
      expect(() => parseTaratariBalanceResponse({ status: true })).toThrow(
         /no current_balance/i,
      );
   });

   it("area lookup uses GET /get-area; flat names only", async () => {
      const { fetchImpl, calls } = stubFetch(() =>
         jsonResponse({ status: true, data: ["Dhanmondi", "Mirpur", ""] }),
      );
      const p = createTaratariProvider(config, fetchImpl);
      await expect(p.listAreas()).resolves.toEqual(["Dhanmondi", "Mirpur"]);
      expect(calls[0].url).toBe(
         "https://taratariexpress.com.bd/api/v1/get-area",
      );
      expect(calls[0].init.headers["Api-Key"]).toBe("test-api-key");
      await expect(p.lookupAreas({ level: "area" })).resolves.toMatchObject({
         level: "area",
         locations: [
            { id: "Dhanmondi", name: "Dhanmondi" },
            { id: "Mirpur", name: "Mirpur" },
         ],
      });
      const before = calls.length;
      await expect(p.lookupAreas({ level: "city" })).rejects.toThrow(
         /only the "area" level/i,
      );
      expect(calls.length).toBe(before);
      expect(() =>
         parseTaratariAreasResponse({ status: true, data: "nope" }),
      ).toThrow(/no data area list/i);
   });

   it("create = bulk with exactly 1 parcel; invoice/COD/area; charges parsed", async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse(CREATE_OK));
      const p = createTaratariProvider(config, fetchImpl);
      const result = await p.createConsignment({
         invoice: "ORD_12",
         recipientName: "Test Customer",
         recipientPhone: "01711111111",
         recipientAddress: "House 1, Dhanmondi",
         recipientArea: "Dhanmondi",
         codAmount: 880.4,
      });
      expect(result.consignmentId).toBe("TT123456");
      expect(result.trackingCode).toBe("TT123456");
      expect(result.deliveryCharge).toBe(69); // total_delivery_charge
      expect(result.providerStatus).toBeNull(); // never invented
      expect(calls[0].url).toBe(
         "https://taratariexpress.com.bd/api/v1/create-parcel-bulk",
      );
      expect(calls[0].init.method).toBe("POST");
      expect(calls[0].init.headers["Api-Key"]).toBe("test-api-key");
      expect(calls[0].init.headers["Secret-Key"]).toBe("test-secret-key");
      expect(JSON.parse(calls[0].init.body)).toEqual({
         parcels: [
            {
               invoice: "ORD_12",
               customer_name: "Test Customer",
               customer_phone: "01711111111",
               customer_address: "House 1, Dhanmondi",
               area: "Dhanmondi",
               cash_collection: 880,
            },
         ],
      });
      expect(parseTaratariCreateResponse(CREATE_OK)).toMatchObject({
         codCharge: 9,
         totalDeliveryCharge: 69,
         currentPayable: 811,
         vatAmount: 0,
      });
   });

   it("missing area rejected before network (never guessed)", async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse(CREATE_OK));
      const p = createTaratariProvider(config, fetchImpl);
      await expect(
         p.createConsignment({
            invoice: "ORD_1",
            recipientName: "A",
            recipientPhone: "01711111111",
            recipientAddress: "Dhanmondi, Dhaka",
            codAmount: 100,
         }),
      ).rejects.toMatchObject({ kind: "provider_rejected" });
      expect(calls).toHaveLength(0);
   });

   it("per-parcel status:false is a definite rejection, not ambiguous", async () => {
      const { fetchImpl } = stubFetch(() =>
         jsonResponse({
            status: true,
            results: [
               {
                  index: 0,
                  status: false,
                  message: "Invalid area",
                  tracking_id: null,
               },
            ],
         }),
      );
      const p = createTaratariProvider(config, fetchImpl);
      const err: any = await p
         .createConsignment({
            invoice: "ORD_1",
            recipientName: "A",
            recipientPhone: "01711111111",
            recipientAddress: "Dhaka",
            recipientArea: "Nowhere",
            codAmount: 100,
         })
         .catch((e) => e);
      expect(err.kind).toBe("provider_rejected");
      expect(err.message).toMatch(/Invalid area/);
      expect(isAmbiguousBookingError(err)).toBe(false);
      // Whole-request rejection without results is also definite.
      expect(() =>
         parseTaratariCreateResponse({ status: false, message: "no balance" }),
      ).toThrow(/rejected the parcel: no balance/i);
   });

   it("malformed create answers are invalid_response (ambiguous, lock held)", async () => {
      for (const body of [
         {},
         { status: true, results: [] },
         { status: true, results: [{ index: 0, status: true }] },
         { status: true, results: [{ index: 0, message: "?" }] },
      ]) {
         const err: any = (() => {
            try {
               parseTaratariCreateResponse(body);
               return null;
            } catch (e) {
               return e;
            }
         })();
         expect(err?.kind).toBe("invalid_response");
         expect(isAmbiguousBookingError(err)).toBe(true);
      }
   });

   it("unconfigured provider throws before network (except getStatus)", async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse({}));
      const p = createTaratariProvider(null, fetchImpl);
      await expect(p.listAreas()).rejects.toThrow(/not configured/i);
      await expect(
         p.createConsignment({
            invoice: "ORD_1",
            recipientName: "A",
            recipientPhone: "01711111111",
            recipientAddress: "Dhaka",
            recipientArea: "Dhanmondi",
            codAmount: 0,
         }),
      ).rejects.toThrow(/not configured/i);
      expect(calls).toHaveLength(0);
   });
});

// Minimal fake DB for booking service tests (REDX pattern).
function fakeDb() {
   const shipments: any[] = [];
   const events: any[] = [];
   const orders: Record<string, any> = {
      "order-1": {
         id: "order-1",
         orderId: "ORD_12",
         isDeleted: false,
         dueAmount: 880,
         status: "CONFIRMED",
         customer: {
            name: "Test",
            phone: "01711111111",
            address: "Dhanmondi, Dhaka",
         },
         items: [],
      },
   };
   let seq = 0;
   const db: any = {
      _shipments: shipments,
      _events: events,
      _orders: orders,
      storeSetting: { findUnique: async () => ({ customConfig: {} }) },
      courierProvider: { findFirst: async ({ where }: any) => ({ id: 'prov-1', adapterId: where?.adapterId, integrationType: 'API', isActive: true, deliveryConfig: null, lastTestOk: true }) },
      order: {
         findUnique: async ({ where }: any) => orders[where.id] ?? null,
         update: async ({ where, data }: any) =>
            Object.assign(orders[where.id], data),
      },
      courierShipment: {
         findUnique: async ({ where }: any) =>
            shipments.find(
               (s) =>
                  (where.id && s.id === where.id) ||
                  (where.idempotencyKey &&
                     s.idempotencyKey === where.idempotencyKey),
            ) ?? null,
         findMany: async ({ where }: any) => {
            db._lastFindManyWhere = where;
            return shipments.filter((s) =>
               where.orderId ? s.orderId === where.orderId : true,
            );
         },
         create: async ({ data }: any) => {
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
               createdAt: new Date(),
               updatedAt: new Date(),
               ...data,
            };
            shipments.push(row);
            return row;
         },
         updateMany: async ({ where, data }: any) => {
            const row = shipments.find(
               (s) =>
                  s.id === where.id &&
                  (!where.bookingState ||
                     s.bookingState === where.bookingState) &&
                  (!("shipmentState" in where) ||
                     (s.shipmentState ?? null) === where.shipmentState),
            );
            if (!row) return { count: 0 };
            Object.assign(row, data);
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
      },
      auditLog: { create: async ({ data }: any) => data },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}

const actor = { id: "user-1", label: "Admin" };
const switchesOn = {
   globalEnabled: true,
   providerEnabled: {
      steadfast: true,
      pathao: true,
      redx: true,
      ecourier: true,
      taratari: true,
   },
};

describe("Taratari booking service wiring", () => {
   it("books with explicit area, COD=round(due), invoice=merchantRef; idempotent", async () => {
      const db = fakeDb();
      const { fetchImpl, calls } = stubFetch(() => jsonResponse(CREATE_OK));
      const deps = {
         db,
         switches: switchesOn,
         configuredProviders: ["taratari" as const], verifiedProviders: ["taratari" as const],
         providerFactory: async () =>
            createTaratariProvider(config, fetchImpl),
      };
      const input = {
         orderId: "order-1",
         provider: "taratari" as const,
         idempotencyKey: "key-1",
         recipientArea: "Dhanmondi",
         actor,
         actorIsAdmin: true,
      };
      const booked = await bookShipment(input, deps);
      expect(booked.bookingState).toBe("BOOKED");
      expect(booked.consignmentId).toBe("TT123456");
      expect(booked.deliveryCharge).toBe(69);
      expect(booked.providerStatus).toBeNull();
      expect(booked.activeOrderKey).toBe("order-1"); // stays active
      expect(db._orders["order-1"].courier).toBe("Taratari Express");
      expect(db._orders["order-1"].status).toBe("CONFIRMED"); // untouched
      const body = JSON.parse(calls[0].init.body);
      expect(body.parcels).toHaveLength(1);
      expect(body.parcels[0].invoice).toBe(booked.merchantRef);
      expect(body.parcels[0].cash_collection).toBe(880);
      expect(body.parcels[0].area).toBe("Dhanmondi");
      // Area persisted for retry in the booking event detail.
      const requested = db._events.find(
         (e: any) => e.type === "BOOKING_REQUESTED",
      );
      expect(requested.detail).toEqual({ recipientArea: "Dhanmondi" });
      // Idempotent repeat: same shipment, no second provider call.
      const again = await bookShipment(input, deps);
      expect(again.id).toBe(booked.id);
      expect(calls).toHaveLength(1);
   });

   it("booking without area fails validation before any shipment/provider call", async () => {
      const db = fakeDb();
      const { fetchImpl, calls } = stubFetch(() => jsonResponse(CREATE_OK));
      const deps = {
         db,
         switches: switchesOn,
         configuredProviders: ["taratari" as const], verifiedProviders: ["taratari" as const],
         providerFactory: async () =>
            createTaratariProvider(config, fetchImpl),
      };
      await expect(
         bookShipment(
            {
               orderId: "order-1",
               provider: "taratari",
               idempotencyKey: "key-no-area",
               actor,
               actorIsAdmin: true,
            },
            deps,
         ),
      ).rejects.toMatchObject({ code: "COURIER_LOCATION_INVALID" });
      expect(db._shipments).toHaveLength(0);
      expect(calls).toHaveLength(0);
   });

   it("per-parcel rejection -> FAILED + lock released; retry reuses stored area", async () => {
      const db = fakeDb();
      let attempt = 0;
      const { fetchImpl, calls } = stubFetch(() => {
         attempt++;
         return attempt === 1
            ? jsonResponse({
                 status: true,
                 results: [
                    { index: 0, status: false, message: "Invalid area" },
                 ],
              })
            : jsonResponse(CREATE_OK);
      });
      const deps = {
         db,
         switches: switchesOn,
         configuredProviders: ["taratari" as const], verifiedProviders: ["taratari" as const],
         providerFactory: async () =>
            createTaratariProvider(config, fetchImpl),
      };
      const failed = await bookShipment(
         {
            orderId: "order-1",
            provider: "taratari",
            idempotencyKey: "key-retry",
            recipientArea: "Dhanmondi",
            actor,
            actorIsAdmin: true,
         },
         deps,
      );
      expect(failed.bookingState).toBe("FAILED");
      expect(failed.activeOrderKey).toBeNull();
      expect(failed.failureReason).toMatch(/Invalid area/);

      const retried = await retryShipment(failed.id, actor, deps);
      expect(retried.bookingState).toBe("BOOKED");
      expect(retried.merchantRef).toBe(failed.merchantRef); // same ref
      expect(JSON.parse(calls[1].init.body).parcels[0].area).toBe(
         "Dhanmondi",
      );
   });

   it("ambiguous create failure stays locked (never blind-retry)", async () => {
      const db = fakeDb();
      const fetchImpl = vi.fn(async () => {
         throw new Error("socket hang up");
      }) as any;
      const deps = {
         db,
         switches: switchesOn,
         configuredProviders: ["taratari" as const], verifiedProviders: ["taratari" as const],
         providerFactory: async () =>
            createTaratariProvider(config, fetchImpl),
      };
      const result = await bookShipment(
         {
            orderId: "order-1",
            provider: "taratari",
            idempotencyKey: "key-amb",
            recipientArea: "Dhanmondi",
            actor,
            actorIsAdmin: true,
         },
         deps,
      );
      expect(result.bookingState).toBe("BOOKING");
      expect(result.activeOrderKey).toBe("order-1");
   });

   it("refresh fails honestly not-implemented; state + Order.status untouched", async () => {
      const db = fakeDb();
      const { fetchImpl } = stubFetch(() => jsonResponse(CREATE_OK));
      const factory = vi.fn(async () =>
         createTaratariProvider(config, fetchImpl),
      );
      const deps = {
         db,
         switches: switchesOn,
         configuredProviders: ["taratari" as const], verifiedProviders: ["taratari" as const],
         providerFactory: factory,
      };
      const booked = await bookShipment(
         {
            orderId: "order-1",
            provider: "taratari",
            idempotencyKey: "key-refresh",
            recipientArea: "Dhanmondi",
            actor,
            actorIsAdmin: true,
         },
         deps,
      );
      factory.mockClear();
      const err: any = await refreshShipment(booked.id, actor, deps).catch(
         (e) => e,
      );
      expect(err).toBeInstanceOf(CourierNotImplementedError);
      expect(err.code).toBe("COURIER_NOT_IMPLEMENTED");
      expect(factory).not.toHaveBeenCalled();
      expect(db._shipments[0].bookingState).toBe("BOOKED");
      expect(db._shipments[0].shipmentState).toBe("Pending");
      expect(db._shipments[0].activeOrderKey).toBe("order-1");
      expect(db._orders["order-1"].status).toBe("CONFIRMED");
   });

   it("cancel/return unsupported with honest no-sync copy", async () => {
      const db = fakeDb();
      const { fetchImpl } = stubFetch(() => jsonResponse(CREATE_OK));
      const deps = {
         db,
         switches: switchesOn,
         configuredProviders: ["taratari" as const], verifiedProviders: ["taratari" as const],
         providerFactory: async () =>
            createTaratariProvider(config, fetchImpl),
      };
      const booked = await bookShipment(
         {
            orderId: "order-1",
            provider: "taratari",
            idempotencyKey: "key-cancel",
            recipientArea: "Dhanmondi",
            actor,
            actorIsAdmin: true,
         },
         deps,
      );
      await expect(
         cancelShipment(booked.id, "changed mind", actor, deps),
      ).rejects.toMatchObject({ code: "COURIER_CANCEL_UNSUPPORTED" });
      await expect(
         cancelShipment(booked.id, null, actor, deps),
      ).rejects.toThrow(/no outcome will sync automatically/i);
      await expect(
         requestSteadfastReturn(booked.id, "refused", actor, deps),
      ).rejects.toThrow(/no outcome will sync automatically/i);
      expect(db._shipments[0].shipmentState).toBe("Pending");
   });

   it("scheduled reconciliation excludes create-only providers from the batch", async () => {
      const db = fakeDb();
      await reconcileActiveShipments({ db });
      expect(db._lastFindManyWhere.provider).toEqual({
         notIn: ["taratari"],
      });
   });
});

describe("Taratari credential storage", () => {
   const ENC_ENV = {
      COURIER_ENCRYPTION_KEY: Buffer.alloc(32, 0x33).toString("base64"),
   };
   function credDb() {
      const rows = new Map<string, any>();
      const db: any = {
         rows,
         courierCredential: {
            findUnique: async ({ where }: any) =>
               rows.get(where.provider) ?? null,
            upsert: async ({ where, create, update }: any) => {
               const existing = rows.get(where.provider);
               const row = existing
                  ? { ...existing, ...update }
                  : { ...create, createdAt: new Date() };
               row.updatedAt = new Date();
               rows.set(where.provider, row);
               return row;
            },
            updateMany: async ({ where, data }: any) => {
               const row = rows.get(where.provider);
               if (!row || row.payload !== where.payload) return { count: 0 };
               Object.assign(row, data, { updatedAt: new Date() });
               return { count: 1 };
            },
         },
         auditLog: { create: async ({ data }: any) => data },
         $transaction: async (fn: any) => fn(db),
      };
      return db;
   }

   it("validate-before-save, blank-preserve, masked/never revealed", async () => {
      const db = credDb();
      const verify = vi.fn(async (_provider: any, _cfg: any) => {});
      const saved = await saveProviderCredentials(
         db,
         "taratari",
         {
            values: {
               TARATARI_API_KEY: "api-key-value",
               TARATARI_SECRET_KEY: "secret-key-value",
            },
         },
         actor,
         undefined,
         ENC_ENV,
         verify,
      );
      expect(saved.ok).toBe(true);
      expect(verify).toHaveBeenCalledTimes(1);
      expect(verify.mock.calls[0][0]).toBe("taratari");
      expect(verify.mock.calls[0][1]).toMatchObject({
         apiKey: "api-key-value",
         secretKey: "secret-key-value",
         baseUrl: "https://taratariexpress.com.bd/api/v1",
      });
      const row = db.rows.get("taratari");
      expect(row.payload).not.toContain("api-key-value");
      expect(row.payload).not.toContain("secret-key-value");
      if (saved.ok) {
         expect(saved.health.maskedHints.TARATARI_API_KEY).toMatch(
            /^••••••••alue$/,
         );
         expect(saved.health.label).toBe("Taratari Express");
      }
      // Secrets are never revealed to the Configure modal.
      await expect(
         getStoredCredentialValues("taratari", db, ENC_ENV),
      ).resolves.toEqual({});

      // Blank-only save preserves values, no provider call.
      const blank = await saveProviderCredentials(
         db,
         "taratari",
         { values: { TARATARI_API_KEY: "", TARATARI_SECRET_KEY: "  " } },
         actor,
         undefined,
         ENC_ENV,
         verify,
      );
      expect(blank.ok).toBe(true);
      expect(verify).toHaveBeenCalledTimes(1);
      const resolved = await resolveProviderConfig("taratari", db, ENC_ENV);
      expect(resolved.config).toMatchObject({
         apiKey: "api-key-value",
         secretKey: "secret-key-value",
      });

      // Failed validation leaves stored credentials unchanged.
      const failing = vi.fn(async () => {
         throw new Error("rejected");
      });
      const rejectedSave = await saveProviderCredentials(
         db,
         "taratari",
         { values: { TARATARI_API_KEY: "wrong-key" } },
         actor,
         undefined,
         ENC_ENV,
         failing,
      );
      expect(rejectedSave.ok).toBe(false);
      const after = await resolveProviderConfig("taratari", db, ENC_ENV);
      expect(after.config).toMatchObject({ apiKey: "api-key-value" });

      // Untrusted base URL rejected.
      const badUrl = await saveProviderCredentials(
         db,
         "taratari",
         { values: {}, baseUrl: "https://evil.example/api/v1" },
         actor,
         undefined,
         ENC_ENV,
         verify,
      );
      expect(badUrl.ok).toBe(false);
   });
});
