import { describe, expect, it } from "vitest";
import { COURIER_REGISTRY } from "../src/lib/courierRegistry";
import { MANUAL_COURIER_NAMES } from "../src/lib/courierSubmission";

describe("Bangladesh courier registry", () => {
   it("lists all 12 providers with unique ids", () => {
      expect(COURIER_REGISTRY).toHaveLength(12);
      expect(new Set(COURIER_REGISTRY.map((e) => e.id)).size).toBe(12);
   });
   it("only Steadfast and Pathao are API-integrated", () => {
      expect(
         COURIER_REGISTRY.filter((e) => e.apiStatus === "integrated").map((e) => e.id),
      ).toEqual(["steadfast", "pathao"]);
   });
   it("manual pickers include every non-integrated provider", () => {
      for (const name of ["RedX","E-Courier","Paperfly","CarryBee","Delivery Tiger","Sundarban","SA Paribahan","Janani Express","Karatoa Courier","PandaGo"]) {
         expect(MANUAL_COURIER_NAMES).toContain(name);
      }
   });
});
