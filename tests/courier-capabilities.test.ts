import { describe, it, expect, vi, beforeEach } from "vitest";
import { createPathaoProvider, resetPathaoTokenCache } from "@src/lib/courier/pathao";
import { createSteadfastProvider } from "@src/lib/courier/steadfast";
import { getPathaoConfig, getSteadfastConfig } from "@src/lib/courier/config";
import {
   canCalculateDeliveryCharge,
   canCancelShipment,
   canLookupAreas,
   canRequestReturn,
   canTestConnection,
   getRegistryNameCapabilities,
   isRegisteredProviderName,
   requireCapability,
   supportsCapability,
} from "@src/lib/courier/capabilities";
import { NO_COURIER_CAPABILITIES } from "@src/lib/courier/types";
import { API_PROVIDER_CAPABILITY_LABELS, COURIER_REGISTRY_NAMES } from "@src/lib/courierSubmission";
import { COURIER_CAPABILITY_DECLARATIONS } from "@src/lib/courier/capabilities";

// Phase 3 Step 1: generalized adapter contract. Hermetic only —
// injected transport, no live provider calls.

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

describe("capability declarations", () => {
   it("Steadfast: return + test, no cancel/area/charge", () => {
      const p = createSteadfastProvider(null);
      expect(p.capabilities).toEqual({
         createBooking: true,
         tracking: true,
         cancelShipment: false,
         returnRequest: true,
         areaLookup: false,
         deliveryCharge: false,
         connectionTest: true,
      });
      expect(canRequestReturn(p)).toBe(true);
      expect(canTestConnection(p)).toBe(true);
      expect(canCancelShipment(p)).toBe(false);
      expect(canLookupAreas(p)).toBe(false);
      expect(canCalculateDeliveryCharge(p)).toBe(false);
      expect("cancelShipment" in p).toBe(false);
   });

   it("Pathao: area + charge + test, no cancel/return", () => {
      const p = createPathaoProvider(null);
      expect(p.capabilities).toEqual({
         createBooking: true,
         tracking: true,
         cancelShipment: false,
         returnRequest: false,
         areaLookup: true,
         deliveryCharge: true,
         connectionTest: true,
      });
      expect(canLookupAreas(p)).toBe(true);
      expect(canCalculateDeliveryCharge(p)).toBe(true);
      expect(canTestConnection(p)).toBe(true);
      expect(canCancelShipment(p)).toBe(false);
      expect(canRequestReturn(p)).toBe(false);
      expect("cancelShipment" in p).toBe(false);
      expect("requestReturn" in p).toBe(false);
   });

   it("all 18 registry names: only Steadfast/Pathao/REDX/eCourier/Taratari Express declare capabilities; Paperfly/CarryBee blocked all-false", () => {
      expect(COURIER_REGISTRY_NAMES).toHaveLength(18);
      for (const name of COURIER_REGISTRY_NAMES) {
         expect(isRegisteredProviderName(name)).toBe(true);
         const caps = getRegistryNameCapabilities(name);
         if (name === "Steadfast" || name === "Pathao" || name === "REDX" || name === "eCourier" || name === "Taratari Express") {
            expect(caps.createBooking).toBe(true);
         } else {
            expect(caps).toEqual(NO_COURIER_CAPABILITIES);
         }
      }
      expect(getRegistryNameCapabilities("Unknown Courier")).toEqual(
         NO_COURIER_CAPABILITIES,
      );
      expect(isRegisteredProviderName("Unknown Courier")).toBe(false);
   });

   it("Phase 4 batch 1: Sundarban/RX Courier/Bahok/DigiBox blocked manual-only, all capabilities false", () => {
      for (const name of ["Sundarban", "RX Courier", "Bahok", "DigiBox"]) {
         expect(isRegisteredProviderName(name)).toBe(true);
         expect(getRegistryNameCapabilities(name)).toEqual(
            NO_COURIER_CAPABILITIES,
         );
      }
   });

   it("Phase 4 batch 2: Courier Fast/S A Paribahan/AJR Courier/Janani Courier blocked manual-only, all capabilities false", () => {
      for (const name of [
         "Courier Fast",
         "S A Paribahan",
         "AJR Courier",
         "Janani Courier",
      ]) {
         expect(isRegisteredProviderName(name)).toBe(true);
         expect(getRegistryNameCapabilities(name)).toEqual(
            NO_COURIER_CAPABILITIES,
         );
      }
   });

   it("Shodagor/Karatoa/USB blocked manual-only, all capabilities false; Taratari create-only", () => {
      for (const name of ["Shodagor Express", "Karatoa Courier", "USB Courier"]) {
         expect(isRegisteredProviderName(name)).toBe(true);
         expect(getRegistryNameCapabilities(name)).toEqual(
            NO_COURIER_CAPABILITIES,
         );
      }
      expect(getRegistryNameCapabilities("Taratari Express")).toEqual({
         createBooking: true,
         tracking: false,
         cancelShipment: false,
         returnRequest: false,
         areaLookup: true,
         deliveryCharge: false,
         connectionTest: true,
      });
   });

   it("unsupported capability throws typed error, never fakes success", () => {
      const steadfast = createSteadfastProvider(null);
      const pathao = createPathaoProvider(null);
      expect(supportsCapability(steadfast, "cancelShipment")).toBe(false);
      expect(supportsCapability("pathao", "areaLookup")).toBe(true);
      expect(() => requireCapability(steadfast, "cancelShipment")).toThrow(
         /does not support capability "cancelShipment"/,
      );
      expect(() => requireCapability(pathao, "returnRequest")).toThrow(
         /does not support capability "returnRequest"/,
      );
      expect(() => requireCapability(steadfast, "returnRequest")).not.toThrow();
   });
});

describe("generic capability methods delegate to existing adapters", () => {
   beforeEach(() => resetPathaoTokenCache());

   it("Steadfast requestReturn + testConnection hit existing endpoints", async () => {
      const calls: string[] = [];
      const fetchImpl = vi.fn(async (url: string) => {
         calls.push(String(url));
         if (String(url).includes("/return-request/store"))
            return jsonResponse({ id: 7, status: "pending" });
         return jsonResponse({ status: 200, current_balance: 100 });
      });
      const p = createSteadfastProvider(
         getSteadfastConfig(STEADFAST_ENV),
         fetchImpl as any,
      );
      const rr = await p.requestReturn({
         consignmentId: "SF1",
         reason: "customer refused",
      });
      expect(rr.returnRequestId).toBe("7");
      await expect(p.testConnection()).resolves.toEqual({ ok: true });
      expect(calls.some((u) => u.includes("/return-request/store"))).toBe(true);
      expect(calls.some((u) => u.includes("/get_balance"))).toBe(true);
   });

   it("Pathao lookupAreas / calculateDeliveryCharge / testConnection", async () => {
      const fetchImpl = vi.fn(async (url: string) => {
         const u = String(url);
         if (u.includes("issue-token"))
            return jsonResponse({ access_token: "tok", expires_in: 432000 });
         if (u.includes("city-list"))
            return jsonResponse({
               data: { data: [{ city_id: 1, city_name: "Dhaka" }] },
            });
         if (u.includes("zone-list"))
            return jsonResponse({
               data: { data: [{ zone_id: 298, zone_name: "Dhanmondi" }] },
            });
         if (u.includes("price-plan"))
            return jsonResponse({ data: { final_price: 80 } });
         return jsonResponse({}, 404);
      });
      const p = createPathaoProvider(
         getPathaoConfig(PATHAO_ENV),
         fetchImpl as any,
      );
      await expect(p.lookupAreas({ level: "city" })).resolves.toEqual({
         level: "city",
         locations: [{ id: 1, name: "Dhaka" }],
      });
      await expect(
         p.lookupAreas({ level: "zone", parentId: 1 }),
      ).resolves.toEqual({
         level: "zone",
         locations: [{ id: 298, name: "Dhanmondi" }],
      });
      const charge = await p.calculateDeliveryCharge({
         weightKg: 1,
         recipientCityId: 1,
         recipientZoneId: 298,
      });
      expect(charge.deliveryCharge).toBe(80);
      await expect(p.testConnection()).resolves.toEqual({ ok: true });
   });

   it("Pathao generic wrappers reject incomplete input before network", async () => {
      const fetchImpl = vi.fn(async () => jsonResponse({}));
      const p = createPathaoProvider(
         getPathaoConfig(PATHAO_ENV),
         fetchImpl as any,
      );
      await expect(p.lookupAreas({ level: "zone" })).rejects.toMatchObject({
         code: "COURIER_AREA_PARENT_REQUIRED",
      });
      await expect(
         p.calculateDeliveryCharge({ weightKg: 1 }),
      ).rejects.toMatchObject({ code: "COURIER_CHARGE_INPUT_INCOMPLETE" });
      expect(fetchImpl).not.toHaveBeenCalled();
   });
});

describe("client capability labels mirror server declarations (Batch B)", () => {
   it("lists exactly the supported capabilities per adapter", () => {
      const labelFor: Record<string, string> = {
         createBooking: "Create", tracking: "Tracking",
         cancelShipment: "Cancel", returnRequest: "Return",
         areaLookup: "Area lookup", deliveryCharge: "Charge quote",
         connectionTest: "Test connection",
      };
      for (const [adapterId, declaration] of Object.entries(COURIER_CAPABILITY_DECLARATIONS)) {
         const labels = API_PROVIDER_CAPABILITY_LABELS[adapterId] ?? [];
         for (const [key, supported] of Object.entries(declaration)) {
            const present = labels.some((l) => l.startsWith(labelFor[key]) || (key === "createBooking" && l.startsWith("Create")));
            expect(present, `${adapterId}.${key}`).toBe(supported);
         }
      }
   });
});
