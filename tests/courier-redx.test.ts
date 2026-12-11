import { describe, it, expect, vi } from "vitest";
import { createRedxProvider, verifyRedxCredentials } from "@src/lib/courier/redx";
import { getRedxConfig, resolveBookingSwitches, isProviderBookable } from "@src/lib/courier/config";
import { validateCourierBaseUrl, validateCourierRequestUrl } from "@src/lib/courier/baseUrl";
import { mapRedxStatus, mapToShipmentState } from "@src/lib/courier/statusMap";
import { SENSITIVE_CREDENTIAL_KEYS } from "@src/lib/courier/credentials";
import {
   parseRedxWebhook,
   processRedxWebhook,
   verifyRedxWebhookToken,
} from "@src/lib/courier/webhook";
import { bookShipment, cancelShipment } from "@src/lib/courier/booking";

// Phase 3 Step 2 REDX — hermetic only, injected transport,
// documented contracts from redx.com.bd/developer-api.

const TOKEN = "test-jwt-token";
const config = {
   accessToken: TOKEN,
   baseUrl: "https://sandbox.redx.com.bd/v1.0.0-beta",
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

describe("REDX config + allowlist", () => {
   it("env config requires token, defaults to production base", () => {
      expect(getRedxConfig({})).toBeNull();
      expect(getRedxConfig({ REDX_ACCESS_TOKEN: TOKEN })).toEqual({
         accessToken: TOKEN,
         baseUrl: "https://openapi.redx.com.bd/v1.0.0-beta",
      });
      expect(
         getRedxConfig({
            REDX_ACCESS_TOKEN: TOKEN,
            REDX_BASE_URL: "https://sandbox.redx.com.bd/v1.0.0-beta",
         })?.baseUrl,
      ).toBe("https://sandbox.redx.com.bd/v1.0.0-beta");
   });

   it("sandbox + production hosts allowlisted, others rejected", () => {
      expect(validateCourierBaseUrl("redx", "https://sandbox.redx.com.bd/v1.0.0-beta").ok).toBe(true);
      expect(validateCourierBaseUrl("redx", "https://openapi.redx.com.bd/v1.0.0-beta").ok).toBe(true);
      expect(validateCourierBaseUrl("redx", "https://openapi.redx.com.bd.evil.com/v1.0.0-beta").ok).toBe(false);
      expect(validateCourierBaseUrl("redx", "http://sandbox.redx.com.bd/v1.0.0-beta").ok).toBe(false);
      expect(validateCourierBaseUrl("redx", "https://sandbox.redx.com.bd/other").ok).toBe(false);
      expect(validateCourierBaseUrl("redx", "https://sandbox.redx.com.bd/v1.0.0-beta?x=1").ok).toBe(false);
      // Documented query-parameter GETs are valid request URLs.
      expect(
         validateCourierRequestUrl(
            "redx",
            "https://sandbox.redx.com.bd/v1.0.0-beta/charge/charge_calculator?weight=1000",
         ).ok,
      ).toBe(true);
   });

   it("booking switch defaults OFF, admin key enables", () => {
      const off = resolveBookingSwitches({});
      expect(off.providerEnabled.redx).toBe(false);
      expect(isProviderBookable("redx", true, off)).toBe(false);
      const on = resolveBookingSwitches({
         courierLiveBookingEnabled: true,
         courierBookingEnabledRedx: true,
      });
      expect(isProviderBookable("redx", true, on, true)).toBe(true);
      expect(isProviderBookable("redx", false, on)).toBe(false);
   });

   it("access token is a sensitive credential key (never revealed)", () => {
      expect(SENSITIVE_CREDENTIAL_KEYS.has("REDX_ACCESS_TOKEN")).toBe(true);
   });
});

describe("REDX adapter (documented contracts)", () => {
   it("capabilities: cancel/area/charge/test, no return", () => {
      const p = createRedxProvider(null);
      expect(p.capabilities).toEqual({
         createBooking: true,
         tracking: true,
         cancelShipment: true,
         returnRequest: false,
         areaLookup: true,
         deliveryCharge: true,
         connectionTest: true,
      });
      expect("requestReturn" in p).toBe(false);
   });

   it("unconfigured provider throws before network", async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse({}));
      const p = createRedxProvider(null, fetchImpl);
      await expect(p.getStatus("X")).rejects.toThrow(/not configured/i);
      expect(calls).toHaveLength(0);
   });

   it("connection test uses GET /areas with API-ACCESS-TOKEN header", async () => {
      const { fetchImpl, calls } = stubFetch(() =>
         jsonResponse({ areas: [{ id: 1, name: "Mohammadpur(Dhaka)", post_code: 1207, division_name: "Dhaka", zone_id: 1 }] }),
      );
      await verifyRedxCredentials(config, fetchImpl);
      expect(calls[0].url).toBe("https://sandbox.redx.com.bd/v1.0.0-beta/areas");
      expect(calls[0].init.headers["API-ACCESS-TOKEN"]).toBe(`Bearer ${TOKEN}`);
   });

   it("create parcel: documented fields, grams, string COD/value", async () => {
      const { fetchImpl, calls } = stubFetch(() =>
         jsonResponse({ tracking_id: "20A312THJDJ8" }),
      );
      const p = createRedxProvider(config, fetchImpl);
      const result = await p.createConsignment({
         invoice: "ORD_12",
         recipientName: "Test Customer",
         recipientPhone: "01711111111",
         recipientAddress: "House 1, Dhanmondi",
         codAmount: 880,
         weightKg: 1.5,
         recipientAreaId: 2,
         note: "Call first",
      });
      expect(result.consignmentId).toBe("20A312THJDJ8");
      expect(result.trackingCode).toBe("20A312THJDJ8");
      const body = JSON.parse(calls[0].init.body);
      expect(calls[0].url).toContain("/v1.0.0-beta/parcel");
      expect(body).toMatchObject({
         customer_name: "Test Customer",
         customer_phone: "01711111111",
         delivery_area_id: 2,
         merchant_invoice_id: "ORD_12",
         cash_collection_amount: "880",
         parcel_weight: 1500,
         instruction: "Call first",
         value: "880",
      });
      expect(body.type).toBeUndefined(); // return flow undocumented
   });

   it("create rejects invalid weight before network; missing tracking_id is ambiguous-shape", async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse({}));
      const p = createRedxProvider(config, fetchImpl);
      await expect(
         p.createConsignment({
            invoice: "ORD_1", recipientName: "A", recipientPhone: "01711111111",
            recipientAddress: "Dhaka", codAmount: 0, weightKg: 0,
         }),
      ).rejects.toThrow(/weight/i);
      expect(calls).toHaveLength(0);
      await expect(
         p.createConsignment({
            invoice: "ORD_1", recipientName: "A", recipientPhone: "01711111111",
            recipientAddress: "Dhaka", codAmount: 0, weightKg: 1,
         }),
      ).rejects.toMatchObject({ kind: "invalid_response" });
   });

   it("status via parcel info; tracking via track endpoint", async () => {
      const { fetchImpl, calls } = stubFetch((url) =>
         url.includes("/parcel/info/")
            ? jsonResponse({ parcel: { tracking_id: "T1", status: "pickup-pending", charge: 60 } })
            : jsonResponse({ tracking: [{ message_en: "Package is created successfully", message_bn: "x", time: "2020-02-04T21:19:41.000Z" }] }),
      );
      const p = createRedxProvider(config, fetchImpl);
      await expect(p.getStatus("T1")).resolves.toMatchObject({
         providerStatus: "pickup-pending",
      });
      await p.trackParcel("T1");
      expect(calls[1].url).toContain("/parcel/track/T1");
   });

   it("cancel via PATCH /parcels status=cancelled; unconfirmed success rejected", async () => {
      const { fetchImpl, calls } = stubFetch(() =>
         jsonResponse({ success: true, message: "Request Accepted" }),
      );
      const p = createRedxProvider(config, fetchImpl);
      await expect(
         p.cancelShipment({ consignmentId: "T1", reason: "Customer refused" }),
      ).resolves.toMatchObject({ providerStatus: "cancelled" });
      expect(calls[0].init.method).toBe("PATCH");
      expect(JSON.parse(calls[0].init.body)).toEqual({
         entity_type: "parcel-tracking-id",
         entity_id: "T1",
         update_details: {
            property_name: "status",
            new_value: "cancelled",
            reason: "Customer refused",
         },
      });
      const bad = createRedxProvider(
         config,
         stubFetch(() => jsonResponse({ success: false, message: "no" })).fetchImpl,
      );
      await expect(bad.cancelShipment({ consignmentId: "T1" })).rejects.toThrow(
         /did not confirm/i,
      );
   });

   it("areas, pickup stores, charge calculator (grams + required ids)", async () => {
      const { fetchImpl, calls } = stubFetch((url) => {
         if (url.includes("/charge/")) return jsonResponse({ deliveryCharge: 60, codCharge: 0 });
         if (url.includes("/pickup/stores"))
            return jsonResponse({ pickup_stores: [{ id: 1, name: "Malibag", address: "Malibagh", area_name: "Malibag", area_id: 1, phone: "8801898000999", created_at: "2021-09-13T10:39:15.000Z" }] });
         return jsonResponse({ areas: [{ id: 13, name: "Kochukhet", post_code: 1206, division_name: "Dhaka", zone_id: 1 }] });
      });
      const p = createRedxProvider(config, fetchImpl);
      await expect(p.listAreas({ postCode: 1206 })).resolves.toEqual([
         { id: 13, name: "Kochukhet", postCode: 1206, divisionName: "Dhaka", zoneId: 1 },
      ]);
      expect(calls[0].url).toContain("/areas?post_code=1206");
      await expect(p.lookupAreas({ level: "area" })).resolves.toMatchObject({
         locations: [{ id: 13, name: "Kochukhet" }],
      });
      await expect(p.lookupAreas({ level: "city" })).rejects.toThrow(/only the "area" level/i);
      await expect(p.listPickupStores()).resolves.toMatchObject([{ id: 1, name: "Malibag" }]);
      await expect(
         p.calculateDeliveryCharge({
            weightKg: 0.5, recipientAreaId: 13, pickupAreaId: 1, codAmount: 880,
         }),
      ).resolves.toMatchObject({ deliveryCharge: 60 });
      const chargeUrl = calls[calls.length - 1].url;
      expect(chargeUrl).toContain("delivery_area_id=13");
      expect(chargeUrl).toContain("pickup_area_id=1");
      expect(chargeUrl).toContain("cash_collection_amount=880");
      expect(chargeUrl).toContain("weight=500");
      // Incomplete charge input rejected before network.
      const before = calls.length;
      await expect(
         p.calculateDeliveryCharge({ weightKg: 1 }),
      ).rejects.toThrow(/delivery_area_id/i);
      expect(calls.length).toBe(before);
   });

   it("error sanitization: token/JWT in provider message never leaks", async () => {
      const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart";
      const { fetchImpl } = stubFetch(() =>
         jsonResponse({ message: `bad token=${TOKEN} jwt ${jwt} see https://internal.example/x` }, 401),
      );
      const p = createRedxProvider(config, fetchImpl);
      const err: any = await p.getStatus("T1").catch((e) => e);
      expect(err.message).not.toContain(TOKEN);
      expect(err.message).not.toContain(jwt);
      expect(err.message).not.toContain("internal.example");
      expect(err.status).toBe(401);
   });
});

describe("REDX status mapping", () => {
   it("documented statuses map; paid/unknown never move state", () => {
      expect(mapRedxStatus("pickup-pending")).toBe("Pending");
      expect(mapRedxStatus("ready-for-delivery")).toBe("In Courier");
      expect(mapRedxStatus("delivery-in-progress")).toBe("In Courier");
      expect(mapRedxStatus("delivered")).toBe("Delivered");
      expect(mapRedxStatus("agent-hold")).toBe("Hold");
      expect(mapRedxStatus("agent-returning")).toBe("In Courier");
      expect(mapRedxStatus("returned")).toBe("Returned");
      expect(mapRedxStatus("cancelled")).toBe("Cancelled");
      expect(mapToShipmentState("redx", "paid")).toBeNull();
      expect(mapToShipmentState("redx", "something-new")).toBeNull();
   });
});

// Minimal fake DB for booking/cancel/webhook service tests.
function fakeDb() {
   const shipments: any[] = [];
   const events: any[] = [];
   const orders: Record<string, any> = {
      "order-1": {
         id: "order-1", orderId: "ORD_12", isDeleted: false, dueAmount: 880,
         customer: { name: "Test", phone: "01711111111", address: "Dhanmondi, Dhaka" },
         items: [],
      },
   };
   let seq = 0;
   const db: any = {
      _shipments: shipments, _events: events, _orders: orders,
      storeSetting: { findUnique: async () => ({ customConfig: {} }) },
      courierProvider: { findFirst: async ({ where }: any) => ({ id: 'prov-1', adapterId: where?.adapterId, integrationType: 'API', isActive: true, deliveryConfig: null, lastTestOk: true }) },
      order: {
         findUnique: async ({ where }: any) => orders[where.id] ?? null,
         update: async ({ where, data }: any) => Object.assign(orders[where.id], data),
      },
      courierShipment: {
         findUnique: async ({ where }: any) =>
            shipments.find((s) =>
               (where.id && s.id === where.id) ||
               (where.idempotencyKey && s.idempotencyKey === where.idempotencyKey)) ?? null,
         findFirst: async ({ where }: any) =>
            shipments.find((s) => s.provider === where.provider && s.consignmentId === where.consignmentId) ?? null,
         findMany: async ({ where }: any) => shipments.filter((s) => s.orderId === where.orderId),
         create: async ({ data }: any) => {
            const row = { id: `ship-${++seq}`, consignmentId: null, trackingCode: null,
               shipmentState: null, providerStatus: null, deliveryCharge: null,
               failureReason: null, bookedAt: null, lastSyncAt: null,
               createdAt: new Date(), updatedAt: new Date(), ...data };
            shipments.push(row); return row;
         },
         updateMany: async ({ where, data }: any) => {
            const row = shipments.find((s) => s.id === where.id &&
               (!where.bookingState || s.bookingState === where.bookingState) &&
               (!("shipmentState" in where) || (s.shipmentState ?? null) === where.shipmentState));
            if (!row) return { count: 0 };
            Object.assign(row, data); return { count: 1 };
         },
      },
      courierShipmentEvent: {
         create: async ({ data }: any) => {
            const row = { id: `evt-${++seq}`, createdAt: new Date(), ...data };
            events.push(row); return row;
         },
         findFirst: async ({ where }: any) =>
            [...events].reverse().find((e) => e.shipmentId === where.shipmentId && e.type === where.type) ?? null,
         findMany: async ({ where, take }: any) => [...events].reverse().filter((e) => e.type === where.type).slice(0, take ?? 50),
         update: async ({ where, data }: any) => {
            const row = events.find((e) => e.id === where.id);
            Object.assign(row, data); return row;
         },
      },
      auditLog: { create: async ({ data }: any) => data },
      $transaction: async (fn: any) => fn(db),
   };
   return db;
}

const actor = { id: "user-1", label: "Admin" };
const switchesOn = {
   globalEnabled: true,
   providerEnabled: { steadfast: true, pathao: true, redx: true, ecourier: true, taratari: true },
};

describe("REDX booking service wiring", () => {
   it("books via adapter, idempotent repeat returns original, cancel converges", async () => {
      const db = fakeDb();
      const { fetchImpl, calls } = stubFetch((url, init) => {
         if (init.method === "PATCH") return jsonResponse({ success: true, message: "Request Accepted" });
         return jsonResponse({ tracking_id: "REDX123" });
      });
      const deps = {
         db, switches: switchesOn, configuredProviders: ["redx" as const], verifiedProviders: ["redx" as const],
         providerFactory: async () => createRedxProvider(config, fetchImpl),
      };
      const input = {
         orderId: "order-1", provider: "redx" as const,
         idempotencyKey: "key-1", weightKg: 1, actor, actorIsAdmin: true,
      };
      const booked = await bookShipment(input, deps);
      expect(booked.bookingState).toBe("BOOKED");
      expect(booked.consignmentId).toBe("REDX123");
      expect(db._orders["order-1"].courier).toBe("REDX");
      // Idempotent repeat: same shipment, no second provider call.
      const again = await bookShipment(input, deps);
      expect(again.id).toBe(booked.id);
      expect(calls.filter((c) => c.init.method === "POST")).toHaveLength(1);
      // Cancel: provider-confirmed Cancelled, terminal release.
      const cancelled = await cancelShipment(booked.id, "Customer refused", actor, deps);
      expect(cancelled.shipmentState).toBe("Cancelled");
      expect(cancelled.activeOrderKey).toBeNull();
      await expect(cancelShipment(booked.id, null, actor, deps)).rejects.toThrow(/terminal/i);
   });

   it("ambiguous create failure stays locked (never blind-retry)", async () => {
      const db = fakeDb();
      const fetchImpl = vi.fn(async () => { throw new Error("socket hang up"); }) as any;
      const deps = {
         db, switches: switchesOn, configuredProviders: ["redx" as const], verifiedProviders: ["redx" as const],
         providerFactory: async () => createRedxProvider(config, fetchImpl),
      };
      const result = await bookShipment({
         orderId: "order-1", provider: "redx", idempotencyKey: "key-2",
         weightKg: 1, actor, actorIsAdmin: true,
      }, deps);
      expect(result.bookingState).toBe("BOOKING");
      expect(result.activeOrderKey).toBe("order-1");
   });
});

describe("REDX webhook", () => {
   it("query-token auth, parse, dedup, unknown shipment", async () => {
      expect(verifyRedxWebhookToken("secret-token", "secret-token")).toBe(true);
      expect(verifyRedxWebhookToken("wrong", "secret-token")).toBe(false);
      expect(verifyRedxWebhookToken(null, "secret-token")).toBe(false);
      expect(verifyRedxWebhookToken("secret-token", undefined)).toBe(false);

      const payload = parseRedxWebhook({
         tracking_number: "REDX123", timestamp: "2026-12-10T10:00:00Z",
         status: "delivered", message_en: "Delivered", message_bn: "x",
         invoice_number: "ORD_12", delivery_type: "regular",
      });
      expect(payload).toEqual({
         consignmentId: "REDX123", invoice: "ORD_12",
         status: "delivered", updatedAt: "2026-12-10T10:00:00Z",
      });
      expect(parseRedxWebhook({ status: "delivered" })).toBeNull();

      const db = fakeDb();
      db._shipments.push({
         id: "ship-1", orderId: "order-1", provider: "redx",
         merchantRef: "ORD_12", consignmentId: "REDX123",
         bookingState: "BOOKED", shipmentState: "In Courier",
         activeOrderKey: "order-1",
      });
      await expect(processRedxWebhook(payload!, db)).resolves.toEqual({ outcome: "applied" });
      expect(db._shipments[0].shipmentState).toBe("Delivered");
      await expect(processRedxWebhook(payload!, db)).resolves.toEqual({ outcome: "duplicate" });
      await expect(
         processRedxWebhook({ ...payload!, consignmentId: "NOPE" }, db),
      ).resolves.toEqual({ outcome: "unknown_shipment" });
      // Invoice mismatch never applies to a different shipment.
      await expect(
         processRedxWebhook({ ...payload!, invoice: "ORD_OTHER" }, db),
      ).resolves.toEqual({ outcome: "unknown_shipment" });
   });
});
