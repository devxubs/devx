import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import {
   eligibleActiveConfiguredProviders,
   providerChargeQuoteView,
   providerTrackingView,
} from "../src/lib/courierSubmission";
import { buildCourierActivity } from "../src/lib/courier/activityLog";

const tab = readFileSync("src/Pages/admin/Settings/Tabs/CourierTab.tsx", "utf8");
const table = readFileSync("src/components/Table/index.tsx", "utf8");
const filter = readFileSync("src/components/Table/Filter.tsx", "utf8");
const orderTable = readFileSync("src/Pages/admin/Order/Table.tsx", "utf8");

const added = (adapterId: string, over: any = {}) => ({
   name: adapterId, displayName: adapterId, adapterId,
   integrationType: "API", isActive: true, ...over,
});
const status = (provider: string, configured = true) => ({ provider, configured });

describe("courier provider visibility + activity filter fix", () => {
   it("1 no providers added/configured -> no quote/tracking rows, empty state", () => {
      const eligible = eligibleActiveConfiguredProviders([], []);
      expect(eligible).toEqual([]);
      expect(providerChargeQuoteView(eligible)).toEqual([]);
      expect(providerTrackingView(eligible)).toEqual([]);
      // Added but unconfigured, and configured but not added, both excluded.
      expect(eligibleActiveConfiguredProviders([added("pathao")], [status("pathao", false)])).toEqual([]);
      expect(eligibleActiveConfiguredProviders([], [status("pathao")])).toEqual([]);
      expect(tab.match(/No active configured providers yet\./g)).toHaveLength(2);
   });

   it("2 one added+active+configured -> only that provider", () => {
      const eligible = eligibleActiveConfiguredProviders(
         [added("pathao", { displayName: "Pathao" }), added("redx")],
         [status("pathao"), status("redx", false)],
      );
      expect(eligible).toEqual([{ adapterId: "pathao", name: "Pathao" }]);
      expect(providerChargeQuoteView(eligible)).toEqual([
         { adapterId: "pathao", name: "Pathao", chargeQuote: "supported" },
      ]);
      expect(providerTrackingView(eligible).map((r) => r.adapterId)).toEqual(["pathao"]);
   });

   it("3 multiple configured -> only eligible, unsupported quote stays unavailable not zero", () => {
      const eligible = eligibleActiveConfiguredProviders(
         [added("steadfast"), added("pathao"), added("taratari"), added("manual", { integrationType: "MANUAL", adapterId: null })],
         [status("steadfast"), status("pathao"), status("taratari")],
      );
      const quotes = providerChargeQuoteView(eligible);
      expect(quotes.map((r) => r.adapterId)).toEqual(["steadfast", "pathao", "taratari"]);
      expect(quotes.find((r) => r.adapterId === "steadfast")?.chargeQuote).toBe("unavailable");
      expect(JSON.stringify(quotes)).not.toContain('"charge":0');
      expect(providerTrackingView(eligible).find((r) => r.adapterId === "taratari"))
         .toMatchObject({ tracking: "unsupported", sync: "unsupported", eta: "unavailable" });
   });

   it("4 disabled or configuration invalidated -> no longer eligible", () => {
      expect(eligibleActiveConfiguredProviders(
         [added("pathao", { isActive: false })], [status("pathao")],
      )).toEqual([]);
      expect(eligibleActiveConfiguredProviders(
         [added("pathao")], [status("pathao", false)],
      )).toEqual([]);
      // Duplicate rows for one adapter collapse to one entry.
      expect(eligibleActiveConfiguredProviders(
         [added("pathao"), added("pathao")], [status("pathao")],
      )).toHaveLength(1);
   });

   it("5 historical shipment/activity records preserved for inactive providers", () => {
      const r = buildCourierActivity({
         events: [{ id: "1", type: "DELIVERED", createdAt: "2026-12-01T10:00:00Z",
            shipment: { provider: "steadfast", merchantRef: "ORD_9", order: { orderId: "ORD_9" } } }],
         auditRows: [], limit: 20, offset: 0,
      });
      expect(r.total).toBe(1);
      expect(r.entries[0].provider).toBe("steadfast");
      // Activity provider filter options still derive from all added
      // providers (not the eligible list), so history stays filterable.
      expect(tab).toContain("dynamicProviders.map");
      expect(tab).not.toMatch(/delete.*activity|activity.*delete/i);
   });

   it("6 activity table opts out of shared-store chips (no Order Status leak)", () => {
      expect(tab).toContain("hideSharedFilterChips");
      expect(table).toContain("hideSharedFilterChips = false");
      expect(table).toContain("hideSharedFilterChips={hideSharedFilterChips}");
      expect(filter).toContain("hideSharedFilterChips = false");
      expect(filter).toContain("{!hideSharedFilterChips && (");
      expect(filter).toContain("if (hideSharedFilterChips) return false");
      // Cause: chips render from the shared store's orderData.
      expect(filter).toContain("filterQueryData.orderData");
      expect(filter).toContain("activeOrderFilters.map");
   });

   it("7 order table retains its original Status filter", () => {
      expect(orderTable).toContain("orderData: { status:");
      expect(orderTable).not.toContain("hideSharedFilterChips");
      // Default is opt-out only; global behaviour unchanged.
      expect(filter).toContain("hideSharedFilterChips = false");
   });

   it("8 activity category/provider/date filters retained", () => {
      expect(tab).toContain("ACTIVITY_CATEGORY_OPTIONS");
      expect(tab).toContain("activityProviderOptions");
      expect(tab).toContain("DateRangePickerCustom");
      expect(tab).toContain("Clear filters");
      expect(tab).toContain("filter={() => activityFilterControls({");
      const rows = [
         { id: "1", type: "BOOKED", createdAt: "2026-12-10T10:00:00Z", shipment: { provider: "pathao", merchantRef: "A" } },
         { id: "2", type: "BOOKED", createdAt: "2026-12-10T11:00:00Z", shipment: { provider: "redx", merchantRef: "B" } },
      ];
      const r = buildCourierActivity({ events: rows, auditRows: [], limit: 20, offset: 0,
         filters: { provider: "pathao" } } as any);
      expect(r.entries).toHaveLength(1);
      expect(r.entries[0].provider).toBe("pathao");
   });

   it("9 pagination and Load More retained", () => {
      expect(tab).toContain("Load more");
      expect(tab).toContain("loadActivity(activity.length)");
      const many = Array.from({ length: 30 }, (_, i) => ({
         id: String(i), type: "SYNC",
         createdAt: new Date(1700000000000 + i * 1000).toISOString(),
         shipment: { provider: "redx", merchantRef: "R" + i },
      }));
      expect(buildCourierActivity({ events: many, auditRows: [], limit: 20, offset: 20 }).entries).toHaveLength(10);
   });
});
