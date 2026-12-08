import { describe, it, expect, vi, beforeEach } from "vitest";
import {
   createPathaoProvider,
   resetPathaoTokenCache,
} from "@src/lib/courier/pathao";
import { createSteadfastProvider } from "@src/lib/courier/steadfast";
import { getPathaoConfig, getSteadfastConfig } from "@src/lib/courier/config";
import { CourierApiError } from "@src/lib/courier/errors";

// Phase C1 provider clients: documented-shape fixtures only.
// No real provider calls.

const PATHAO_ENV = {
   PATHAO_CLIENT_ID: "cid",
   PATHAO_CLIENT_SECRET: "csecret",
   PATHAO_USERNAME: "merchant@example.com",
   PATHAO_PASSWORD: "pw",
   PATHAO_STORE_ID: "12345",
};
const STEADFAST_ENV = {
   STEADFAST_API_KEY: "akey",
   STEADFAST_SECRET_KEY: "skey",
};

function jsonResponse(body: any, status = 200) {
   return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(body),
      json: async () => body,
   };
}

const input = {
   invoice: "ORD_12",
   recipientName: "Test Customer",
   recipientPhone: "01711111111",
   recipientAddress: "House 1, Road 2, Dhanmondi, Dhaka",
   codAmount: 880,
};

describe("Pathao client (C1)", () => {
   beforeEach(() => resetPathaoTokenCache());

   it("creates order with documented payload, omits null locations", async () => {
      const calls: any[] = [];
      const fetchImpl = vi.fn(async (url: string, init: any) => {
         calls.push({ url: String(url), init });
         if (String(url).includes("issue-token"))
            return jsonResponse({
               token_type: "Bearer",
               expires_in: 432000,
               access_token: "tok-1",
               refresh_token: "ref-1",
            });
         return jsonResponse({
            message: "Order Created Successfully",
            type: "success",
            code: 200,
            data: {
               consignment_id: "PTH123",
               merchant_order_id: "ORD_12",
               order_status: "Pending",
               delivery_fee: 80,
            },
         });
      });
      const provider = createPathaoProvider(
         getPathaoConfig(PATHAO_ENV),
         fetchImpl as any,
      );
      const result = await provider.createConsignment({
         ...input,
         weightKg: 1,
      });
      expect(result.consignmentId).toBe("PTH123");
      expect(result.deliveryCharge).toBe(80);
      expect(result.providerStatus).toBe("Pending");
      const createCall = calls.find((c) => c.url.endsWith("/orders"));
      const body = JSON.parse(createCall.init.body);
      expect(body.store_id).toBe(12345);
      expect(body.merchant_order_id).toBe("ORD_12");
      expect(body.delivery_type).toBe(48);
      expect(body.item_type).toBe(2);
      expect(body.item_weight).toBe(1);
      expect(body.amount_to_collect).toBe(880);
      expect("recipient_city" in body).toBe(false);
      expect(createCall.init.headers.Authorization).toBe("Bearer tok-1");
   });

   it("sends location IDs only when selected", async () => {
      const fetchImpl = vi.fn(async (url: string) => {
         if (String(url).includes("issue-token"))
            return jsonResponse({ access_token: "tok", expires_in: 432000 });
         return jsonResponse({
            data: { consignment_id: "X1", order_status: "Pending" },
         });
      });
      const provider = createPathaoProvider(
         getPathaoConfig(PATHAO_ENV),
         fetchImpl as any,
      );
      await provider.createConsignment({
         ...input,
         recipientCityId: 1,
         recipientZoneId: 298,
      });
      const createCall = fetchImpl.mock.calls.find((c: any[]) =>
         String(c[0]).endsWith("/orders"),
      ) as any[];
      const body = JSON.parse(createCall[1].body);
      expect(body.recipient_city).toBe(1);
      expect(body.recipient_zone).toBe(298);
      expect("recipient_area" in body).toBe(false);
   });

   it("422 maps to provider_rejected; status + locations parse", async () => {
      const fetchImpl = vi.fn(async (url: string) => {
         const u = String(url);
         if (u.includes("issue-token"))
            return jsonResponse({ access_token: "tok", expires_in: 432000 });
         if (u.endsWith("/orders"))
            return jsonResponse({ message: "validation failed" }, 422);
         if (u.includes("/info"))
            return jsonResponse({
               data: {
                  consignment_id: "PTH123",
                  order_status: "Delivered",
                  order_status_slug: "Delivered",
               },
            });
         if (u.includes("city-list"))
            return jsonResponse({
               data: { data: [{ city_id: 1, city_name: "Dhaka" }] },
            });
         return jsonResponse({}, 404);
      });
      const provider = createPathaoProvider(
         getPathaoConfig(PATHAO_ENV),
         fetchImpl as any,
      );
      await expect(provider.createConsignment(input)).rejects.toMatchObject({
         kind: "provider_rejected",
         status: 422,
      });
      const status = await provider.getStatus("PTH123");
      expect(status.providerStatus).toBe("Delivered");
      const cities = await provider.listCities();
      expect(cities).toEqual([{ id: 1, name: "Dhaka" }]);
   });

   it("M3: 401 on POST create is NOT auto-retried", async () => {
      let orderCalls = 0;
      const fetchImpl = vi.fn(async (url: string) => {
         const u = String(url);
         if (u.includes("issue-token"))
            return jsonResponse({ access_token: "tok", expires_in: 432000 });
         orderCalls++;
         return jsonResponse({ message: "unauth" }, 401);
      });
      const provider = createPathaoProvider(
         getPathaoConfig(PATHAO_ENV),
         fetchImpl as any,
      );
      await expect(provider.createConsignment(input)).rejects.toMatchObject({
         status: 401,
      });
      expect(orderCalls).toBe(1);
   });

   it("401 on GET drops token cache and retries once", async () => {
      let tokenCalls = 0;
      let infoCalls = 0;
      const fetchImpl = vi.fn(async (url: string) => {
         const u = String(url);
         if (u.includes("issue-token")) {
            tokenCalls++;
            return jsonResponse({
               access_token: `tok-${tokenCalls}`,
               expires_in: 432000,
            });
         }
         infoCalls++;
         if (infoCalls === 1) return jsonResponse({ message: "unauth" }, 401);
         return jsonResponse({
            data: { consignment_id: "X2", order_status: "Delivered" },
         });
      });
      const provider = createPathaoProvider(
         getPathaoConfig(PATHAO_ENV),
         fetchImpl as any,
      );
      const status = await provider.getStatus("X2");
      expect(status.providerStatus).toBe("Delivered");
      expect(tokenCalls).toBe(2);
      expect(infoCalls).toBe(2);
   });
});

describe("Steadfast client (C1)", () => {
   it("status by invoice + return request use documented paths", async () => {
      const calls: any[] = [];
      const fetchImpl = vi.fn(async (url: string, init: any) => {
         calls.push({ url: String(url), init });
         const u = String(url);
         if (u.includes("status_by_invoice"))
            return jsonResponse({ status: 200, delivery_status: "pending" });
         if (u.includes("return-request/store"))
            return jsonResponse({
               id: 12,
               consignment_id: 1424107,
               status: "pending",
            });
         return jsonResponse({}, 404);
      });
      const provider = createSteadfastProvider(
         getSteadfastConfig(STEADFAST_ENV),
         fetchImpl as any,
      );
      const status = await provider.getStatusByInvoice("ORD_12");
      expect(status.providerStatus).toBe("pending");
      const rr = await provider.createReturnRequest({
         consignmentId: "1424107",
         reason: "Customer refused",
      });
      expect(rr.returnRequestId).toBe("12");
      expect(rr.requestStatus).toBe("pending");
      const rrCall = calls.find((c) => c.url.includes("return-request"));
      const body = JSON.parse(rrCall.init.body);
      expect(body.identifier_type).toBe("consignment_id");
      expect(body.reason).toBe("Customer refused");
      expect(rrCall.init.headers["Api-Key"]).toBe("akey");
   });

   it("body-level rejection is provider_rejected, not success", async () => {
      const fetchImpl = vi.fn(async () =>
         jsonResponse({ status: 400, message: "invoice already exists" }),
      );
      const provider = createSteadfastProvider(
         getSteadfastConfig(STEADFAST_ENV),
         fetchImpl as any,
      );
      await expect(provider.createConsignment(input)).rejects.toBeInstanceOf(
         CourierApiError,
      );
      await expect(provider.createConsignment(input)).rejects.toMatchObject({
         kind: "provider_rejected",
      });
   });
});
