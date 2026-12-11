import { describe, it, expect, vi } from "vitest";
import {
   createEcourierProvider,
   ecourierProductId,
   verifyEcourierCredentials,
} from "@src/lib/courier/ecourier";
import {
   getEcourierConfig,
   resolveBookingSwitches,
   isProviderBookable,
} from "@src/lib/courier/config";
import { validateCourierBaseUrl } from "@src/lib/courier/baseUrl";
import { mapEcourierStatus, mapToShipmentState } from "@src/lib/courier/statusMap";
import { SENSITIVE_CREDENTIAL_KEYS } from "@src/lib/courier/credentials";
import {
   getRegistryNameCapabilities,
   supportsCapability,
} from "@src/lib/courier/capabilities";
import { NO_COURIER_CAPABILITIES } from "@src/lib/courier/types";
import {
   bookShipment,
   cancelShipment,
   reconcileAmbiguousShipment,
} from "@src/lib/courier/booking";

// Phase 3 batch eCourier — hermetic only, injected transport,
// documented contracts from official Merchant API v5.5.

const config = {
   apiKey: "test-api-key",
   apiSecret: "test-api-secret",
   userId: "merchant-1",
   packageCode: "#2431",
   baseUrl: "https://staging.ecourier.com.bd/api",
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

const PACKAGES = [
   {
      package_name: "SAMEDAY_Inside_120tk",
      package_code: "#2431",
      shipping_charge: "120",
      weight: "Up To 500gm",
      delivery_time: "Same Day(8Hr)",
      coverage_id: "1",
      coverage: "Inside Dhaka",
   },
];

describe("eCourier config + allowlist", () => {
   it("env config requires all four values, defaults to live base", () => {
      expect(getEcourierConfig({})).toBeNull();
      expect(
         getEcourierConfig({
            ECOURIER_API_KEY: "k",
            ECOURIER_API_SECRET: "s",
            ECOURIER_USER_ID: "u",
         }),
      ).toBeNull(); // package code required — never guessed
      expect(
         getEcourierConfig({
            ECOURIER_API_KEY: "k",
            ECOURIER_API_SECRET: "s",
            ECOURIER_USER_ID: "u",
            ECOURIER_PACKAGE_CODE: "#2431",
         })?.baseUrl,
      ).toBe("https://backoffice.ecourier.com.bd/api");
   });

   it("staging + live hosts allowlisted, others rejected", () => {
      expect(validateCourierBaseUrl("ecourier", "https://staging.ecourier.com.bd/api").ok).toBe(true);
      expect(validateCourierBaseUrl("ecourier", "https://backoffice.ecourier.com.bd/api").ok).toBe(true);
      expect(validateCourierBaseUrl("ecourier", "https://staging.ecourier.com.bd.evil.com/api").ok).toBe(false);
      expect(validateCourierBaseUrl("ecourier", "http://staging.ecourier.com.bd/api").ok).toBe(false);
      expect(validateCourierBaseUrl("ecourier", "https://staging.ecourier.com.bd/other").ok).toBe(false);
      expect(validateCourierBaseUrl("ecourier", "https://staging.ecourier.com.bd").ok).toBe(false);
   });

   it("booking switch defaults OFF, admin key enables", () => {
      const off = resolveBookingSwitches({});
      expect(off.providerEnabled.ecourier).toBe(false);
      expect(isProviderBookable("ecourier", true, off)).toBe(false);
      const on = resolveBookingSwitches({
         courierLiveBookingEnabled: true,
         courierBookingEnabledEcourier: true,
      });
      expect(isProviderBookable("ecourier", true, on, true)).toBe(true);
   });

   it("secrets are sensitive; user id + package code are not", () => {
      expect(SENSITIVE_CREDENTIAL_KEYS.has("ECOURIER_API_KEY")).toBe(true);
      expect(SENSITIVE_CREDENTIAL_KEYS.has("ECOURIER_API_SECRET")).toBe(true);
      expect(SENSITIVE_CREDENTIAL_KEYS.has("ECOURIER_USER_ID")).toBe(false);
      expect(SENSITIVE_CREDENTIAL_KEYS.has("ECOURIER_PACKAGE_CODE")).toBe(false);
   });

   it("capabilities explicit; Paperfly/CarryBee blocked all-false", () => {
      const p = createEcourierProvider(config, stubFetch(() => jsonResponse([])).fetchImpl);
      expect(supportsCapability(p, "createBooking")).toBe(true);
      expect(supportsCapability(p, "cancelShipment")).toBe(true);
      expect(supportsCapability(p, "areaLookup")).toBe(true);
      expect(supportsCapability(p, "connectionTest")).toBe(true);
      // Absent from v5.5 — never faked.
      expect(supportsCapability(p, "returnRequest")).toBe(false);
      expect(supportsCapability(p, "deliveryCharge")).toBe(false);
      expect("requestReturn" in p).toBe(false);
      expect(getRegistryNameCapabilities("Paperfly")).toEqual(NO_COURIER_CAPABILITIES);
      expect(getRegistryNameCapabilities("CarryBee")).toEqual(NO_COURIER_CAPABILITIES);
   });
});

describe("eCourier adapter", () => {
   it("connection test uses /packages and verifies assigned package code", async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse(PACKAGES));
      await verifyEcourierCredentials(config, fetchImpl);
      expect(calls[0].url).toBe("https://staging.ecourier.com.bd/api/packages");
      expect(calls[0].init.headers["API-KEY"]).toBe("test-api-key");
      expect(calls[0].init.headers["API-SECRET"]).toBe("test-api-secret");
      expect(calls[0].init.headers["USER-ID"]).toBe("merchant-1");
      // Unassigned package code is rejected, never guessed.
      await expect(
         verifyEcourierCredentials({ ...config, packageCode: "#9999" }, fetchImpl),
      ).rejects.toThrow(/not in the assigned package list/);
   });

   it("create sends documented fields, product_id ≤20, COD integer", async () => {
      const { fetchImpl, calls } = stubFetch(() =>
         jsonResponse({ errors: [], response_code: 200, message: "Order Submitted", ID: "ECR1030102170392" }),
      );
      const p = createEcourierProvider(config, fetchImpl);
      const result = await p.createConsignment({
         invoice: "ORD_12",
         recipientName: "Test",
         recipientPhone: "01711111111",
         recipientAddress: "House 1, Road 2",
         recipientCity: "Dhaka",
         recipientThana: "Badda",
         recipientArea: "Badda",
         recipientZip: "1212",
         codAmount: 880,
      });
      expect(result.consignmentId).toBe("ECR1030102170392");
      const body = JSON.parse(calls[0].init.body);
      expect(calls[0].url.endsWith("/order-place")).toBe(true);
      expect(body).toMatchObject({
         recipient_name: "Test",
         recipient_mobile: "01711111111",
         recipient_city: "Dhaka",
         recipient_thana: "Badda",
         recipient_area: "Badda",
         package_code: "#2431",
         product_price: 880,
         payment_method: "COD",
         recipient_zip: "1212",
         product_id: "ORD_12",
      });
   });

   it("product_id derivation: verbatim ≤20, deterministic hash beyond, no truncation collisions", () => {
      expect(ecourierProductId("ORD_12")).toBe("ORD_12");
      const a = ecourierProductId("INV-20261210-ORD_123456789");
      const b = ecourierProductId("INV-20261210-ORD_987654321");
      expect(a).toHaveLength(20);
      expect(a).toBe(ecourierProductId("INV-20261210-ORD_123456789"));
      expect(a).not.toBe(b);
   });

   it("create rejects zero COD, long address, missing location before network", async () => {
      const { fetchImpl, calls } = stubFetch(() => jsonResponse({}));
      const p = createEcourierProvider(config, fetchImpl);
      const base = {
         invoice: "ORD_12", recipientName: "Test",
         recipientPhone: "01711111111", recipientAddress: "House 1",
         recipientCity: "Dhaka", recipientThana: "Badda",
         recipientArea: "Badda", recipientZip: "1212", codAmount: 880,
      };
      await expect(p.createConsignment({ ...base, codAmount: 0 })).rejects.toThrow(/COD amount above 0/);
      await expect(
         p.createConsignment({ ...base, recipientAddress: "x".repeat(41) }),
      ).rejects.toThrow(/limit is 40/);
      await expect(
         p.createConsignment({ ...base, recipientCity: undefined }),
      ).rejects.toThrow(/recipient_city is required/);
      expect(calls).toHaveLength(0);
   });

   it("duplicate product_id+mobile is a definite sanitized rejection", async () => {
      const { fetchImpl } = stubFetch(() =>
         jsonResponse(
            { errors: ["Invalid Request", "Duplicate product id and mobile supplied"], response_code: 400 },
            400,
         ),
      );
      const p = createEcourierProvider(config, fetchImpl);
      await expect(
         p.createConsignment({
            invoice: "ORD_12", recipientName: "Test",
            recipientPhone: "01711111111", recipientAddress: "House 1",
            recipientCity: "Dhaka", recipientThana: "Badda",
            recipientArea: "Badda", recipientZip: "1212", codAmount: 880,
         }),
      ).rejects.toThrow(/Duplicate product id/);
   });

   it("error sanitization: secrets in provider errors never leak", async () => {
      const { fetchImpl } = stubFetch(() =>
         jsonResponse(
            { errors: ["api_key=test-api-key secret=test-api-secret https://internal.example/x"], response_code: 400 },
            400,
         ),
      );
      const p = createEcourierProvider(config, fetchImpl);
      const err = await p.listPackages().catch((e) => e);
      expect(err.message).not.toContain("test-api-key");
      expect(err.message).not.toContain("test-api-secret");
      expect(err.message).not.toContain("internal.example");
   });

   it("tracking parses documented history; no-data is definite rejection", async () => {
      const { fetchImpl, calls } = stubFetch((url, init) => {
         const body = JSON.parse(init.body);
         if (body.ecr === "ECR1" || body.product_id === "ORD_12") {
            return jsonResponse({
               response_code: 200, message: "Success",
               query_data: [{
                  status: [
                     ["On the way to Delivery", "Status has been changed", "2017-01-20 12:03:39"],
                     ["Initiated", "An order has been made by ecommerce", "2017-01-20 12:00:09"],
                  ],
                  REFID: "ECR1", product_id: "ORD_12",
               }],
            });
         }
         return jsonResponse({ response_code: 200, message: "Success", query_data: "No Data Found" });
      });
      const p = createEcourierProvider(config, fetchImpl);
      await expect(p.getStatus("ECR1")).resolves.toMatchObject({
         providerStatus: "On the way to Delivery",
      });
      const byProduct = await p.getStatusByProductId("ORD_12");
      expect(byProduct.consignmentId).toBe("ECR1");
      expect(JSON.parse(calls[1].init.body)).toEqual({ product_id: "ORD_12" });
      await expect(p.getStatus("NOPE")).rejects.toThrow(/no parcel/);
   });

   it("cancel sends mandatory comment; unconfirmed cancel never moves state", async () => {
      const { fetchImpl, calls } = stubFetch((url, init) => {
         const body = JSON.parse(init.body);
         return body.tracking === "ECR1"
            ? jsonResponse({ success: "true", message: "Order canceled" })
            : jsonResponse({ success: "false", message: "Order not canceled" });
      });
      const p = createEcourierProvider(config, fetchImpl);
      await expect(
         p.cancelShipment({ consignmentId: "ECR1", reason: "Customer refused" }),
      ).resolves.toMatchObject({ providerStatus: "Cancelled" });
      expect(JSON.parse(calls[0].init.body)).toEqual({
         tracking: "ECR1", comment: "Customer refused",
      });
      await expect(p.cancelShipment({ consignmentId: "ECR2" })).rejects.toThrow(
         /did not confirm/,
      );
   });

   it("location lookups use documented endpoints and shapes", async () => {
      const { fetchImpl, calls } = stubFetch((url) => {
         if (url.endsWith("/city-list"))
            return jsonResponse([{ name: "Dhaka", value: "Dhaka" }]);
         if (url.endsWith("/thana-list"))
            return jsonResponse({ success: true, message: [{ name: "Badda", value: "Badda" }] });
         if (url.endsWith("/area-by-district"))
            return jsonResponse({ success: true, data: [{ id: 2, hub_id: 1, post_code: "1212", name: "Gulshan-2" }] });
         if (url.endsWith("/payment-status"))
            return jsonResponse({ success: true, message: { payment_id: 20, collected_amount: 500 } });
         return jsonResponse({ success: true, message: [] });
      });
      const p = createEcourierProvider(config, fetchImpl);
      await expect(p.lookupAreas({ level: "city" })).resolves.toMatchObject({
         locations: [{ id: "Dhaka", name: "Dhaka" }],
      });
      await expect(
         p.lookupAreas({ level: "zone", parentId: "Dhaka" }),
      ).resolves.toMatchObject({ locations: [{ id: "Badda", name: "Badda" }] });
      await expect(
         p.lookupAreas({ level: "area", parentId: "Dhaka" }),
      ).resolves.toMatchObject({ locations: [{ id: "Gulshan-2", name: "Gulshan-2" }] });
      await expect(p.lookupAreas({ level: "zone" })).rejects.toThrow(/requires the parent/);
      await expect(p.paymentStatus("ECR1")).resolves.toMatchObject({ success: true });
      expect(calls.map((c) => c.url.split("/api")[1])).toEqual([
         "/city-list", "/thana-list", "/area-by-district", "/payment-status",
      ]);
   });
});

describe("eCourier status mapping", () => {
   it("documented history statuses map; unknown never moves state", () => {
      expect(mapEcourierStatus("Initiated")).toBe("Pending");
      expect(mapEcourierStatus("Initiated API")).toBe("Pending");
      expect(mapEcourierStatus("Picked Up")).toBe("In Courier");
      expect(mapEcourierStatus("In Transit")).toBe("In Courier");
      expect(mapEcourierStatus("On the way to Delivery")).toBe("In Courier");
      expect(mapEcourierStatus("Delivered")).toBe("Delivered");
      expect(mapEcourierStatus("Cancelled")).toBe("Cancelled");
      expect(mapToShipmentState("ecourier", "something-new")).toBeNull();
   });
});

// Minimal fake DB for booking/cancel/reconcile service tests.
function fakeDb() {
   const shipments: any[] = [];
   const events: any[] = [];
   const orders: Record<string, any> = {
      "order-1": {
         id: "order-1", orderId: "ORD_12", isDeleted: false, dueAmount: 880,
         customer: { name: "Test", phone: "01711111111", address: "House 1, Road 2" },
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
            events.find((e) => e.shipmentId === where.shipmentId && e.type === where.type) ?? null,
         updateMany: async () => ({ count: 1 }),
         deleteMany: async () => ({ count: 1 }),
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
const bookingInput = {
   orderId: "order-1", provider: "ecourier" as const,
   idempotencyKey: "key-1", recipientCity: "Dhaka",
   recipientThana: "Badda", recipientArea: "Badda",
   recipientZip: "1212", actor, actorIsAdmin: true,
};

describe("eCourier booking service wiring", () => {
   it("books via adapter, idempotent repeat, cancel converges, Order.status untouched", async () => {
      const db = fakeDb();
      const { fetchImpl, calls } = stubFetch((url) =>
         url.endsWith("/cancel-order")
            ? jsonResponse({ success: "true", message: "Order canceled" })
            : jsonResponse({ errors: [], response_code: 200, message: "Order Submitted", ID: "ECR999" }),
      );
      const deps = {
         db, switches: switchesOn, configuredProviders: ["ecourier" as const], verifiedProviders: ["ecourier" as const],
         providerFactory: async () => createEcourierProvider(config, fetchImpl),
      };
      const booked = await bookShipment(bookingInput, deps);
      expect(booked.bookingState).toBe("BOOKED");
      expect(booked.consignmentId).toBe("ECR999");
      expect(db._orders["order-1"].courier).toBe("eCourier");
      expect(db._orders["order-1"].status).toBeUndefined();
      const again = await bookShipment(bookingInput, deps);
      expect(again.id).toBe(booked.id);
      expect(calls.filter((c) => c.url.endsWith("/order-place"))).toHaveLength(1);
      const cancelled = await cancelShipment(booked.id, "Customer refused", actor, deps);
      expect(cancelled.shipmentState).toBe("Cancelled");
      expect(cancelled.activeOrderKey).toBeNull();
   });

   it("missing location fields block booking before provider call", async () => {
      const db = fakeDb();
      const { fetchImpl, calls } = stubFetch(() => jsonResponse({}));
      const deps = {
         db, switches: switchesOn, configuredProviders: ["ecourier" as const], verifiedProviders: ["ecourier" as const],
         providerFactory: async () => createEcourierProvider(config, fetchImpl),
      };
      await expect(
         bookShipment({ ...bookingInput, recipientCity: null }, deps),
      ).rejects.toThrow(/recipient city/);
      expect(calls).toHaveLength(0);
      expect(db._shipments).toHaveLength(0);
   });

   it("ambiguous create stays locked; track-by-product_id reconcile adopts", async () => {
      const db = fakeDb();
      let mode: "fail" | "track" = "fail";
      const { fetchImpl } = stubFetch((url) => {
         if (mode === "fail") throw new Error("socket hang up");
         return jsonResponse({
            response_code: 200, message: "Success",
            query_data: [{
               status: [["Initiated", "", "2026-12-10 12:00:09"]],
               REFID: "ECR777", product_id: "ORD_12",
            }],
         });
      });
      const deps = {
         db, switches: switchesOn, configuredProviders: ["ecourier" as const], verifiedProviders: ["ecourier" as const],
         providerFactory: async () => createEcourierProvider(config, fetchImpl),
      };
      const result = await bookShipment(bookingInput, deps);
      expect(result.bookingState).toBe("BOOKING");
      expect(result.activeOrderKey).toBe("order-1");
      mode = "track";
      const adopted = await reconcileAmbiguousShipment(
         result.id, actor, { kind: "auto" }, deps,
      );
      expect(adopted.bookingState).toBe("BOOKED");
      expect(adopted.consignmentId).toBe("ECR777");
   });
});
