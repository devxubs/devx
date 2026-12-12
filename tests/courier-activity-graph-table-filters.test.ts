import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { canDeleteUnconfiguredProvider } from "../src/lib/courierSubmission";

const tab = readFileSync("src/Pages/admin/Settings/Tabs/CourierTab.tsx", "utf8");
const route = readFileSync("src/app/api/courier/providers/[id]/route.ts", "utf8");
const orderTable = readFileSync("src/Pages/admin/Order/Table.tsx", "utf8");
const customTable = readFileSync("src/components/Table/index.tsx", "utf8");
const tableFilter = readFileSync("src/components/Table/Filter.tsx", "utf8");

// Slice one loader/function body for scoped assertions.
const segment = (from: string, to: string) => {
   const a = tab.indexOf(from);
   const b = tab.indexOf(to, a);
   expect(a).toBeGreaterThanOrEqual(0);
   expect(b).toBeGreaterThan(a);
   return tab.slice(a, b);
};
const graphLoader = segment("const loadGraphActivity", "const activityFiltersActive");
const tableLoader = segment("const loadActivity = async", "// Graphs only");
const graphArea = segment(">Graph filters<", "Activity Records");
const tableSlot = segment("filter={() => activityFilterControls({", "columns={[");
const deleteFn = segment("const deleteProvider", "// A registry courier");

describe("courier activity graph/table filters + unconfigured delete", () => {
   it("1 Courier Report merges Overview + Activity Logs inline, no modal/button", () => {
      expect(tab).toContain('id="courier-report"');
      expect(tab).toContain('<SectionHeader title="Courier Report" />');
      expect(tab).not.toContain('id="courier-overview"');
      expect(tab).not.toContain('title="Overview"');
      expect(tab).not.toContain("activityOpen");
      expect(tab).not.toContain("activityLogsButtonSx");
      expect(tab).not.toContain("solar:history-bold-duotone");
      expect(tab).not.toContain("Courier Activity Logs");
      // Other sections unchanged; no chip navigation reintroduced.
      for (const id of ["providers","general","live-booking","pickup-warehouse","cod-charges","tracking-status"])
         expect(tab).toContain(`id="courier-${id}"`);
      expect(tab).not.toContain("COURIER_SECTIONS");
      expect(tab).not.toContain("scrollIntoView");
      // Add Courier keeps the shared icon-button style.
      expect(tab).toContain('startIcon={<Icon icon="solar:add-circle-bold" size="18px"');
   });

   it("2 graph filters affect graphs only", () => {
      expect(graphLoader).toContain("setGraphSummary");
      expect(graphLoader).toContain("setGraphTotal");
      expect(graphLoader).not.toContain("setActivity(");
      expect(graphLoader).not.toContain("setActivityTotal");
      expect(graphArea).toContain("setGraphCategory");
      expect(graphArea).toContain("loadGraphActivity(next)");
      expect(graphArea).not.toContain("setActivityCategory");
      expect(graphArea).not.toContain("loadActivity(0");
      // Separate request refs: a graph response cannot clobber table state.
      expect(tab).toContain("graphRequestRef");
      expect(tab).toContain("activityRequestRef");
   });

   it("3 table filters affect table only, inside CustomTable toolbar slot", () => {
      expect(tableLoader).toContain("setActivity(");
      expect(tableLoader).toContain("setActivityTotal");
      expect(tableLoader).not.toContain("setGraphSummary");
      expect(tableLoader).not.toContain("setGraphTotal");
      expect(tableSlot).toContain("setActivityCategory");
      expect(tableSlot).toContain("loadActivity(0, next)");
      expect(tableSlot).not.toContain("setGraphCategory");
      expect(tableSlot).not.toContain("loadGraphActivity");
      expect(tab).toContain("hideSharedFilterChips");
      expect(tab).toContain("DateRangePickerCustom");
   });

   it("4 clearing one area does not clear the other", () => {
      const graphClear = graphArea.slice(graphArea.indexOf("onClear:"));
      expect(graphClear).toContain('setGraphCategory("all")');
      expect(graphClear).not.toContain("setActivityCategory");
      const tableClear = tableSlot.slice(tableSlot.indexOf("onClear:"));
      expect(tableClear).toContain('setActivityCategory("all")');
      expect(tableClear).not.toContain("setGraphCategory");
   });

   it("5 activity table has no Order Status filter", () => {
      expect(tab).toContain("hideSharedFilterChips");
      expect(tab).not.toContain("orderData");
   });

   it("6 orders table retains its Status filter", () => {
      expect(orderTable).toContain("orderData: { status:");
      expect(orderTable).not.toContain("hideSharedFilterChips");
   });

   it("7 unconfigured provider shows Delete", () => {
      expect(canDeleteUnconfiguredProvider(
         { adapterId: "pathao", integrationType: "API" },
         [{ provider: "pathao", configured: false }],
      )).toBe(true);
      // Assignment-only provider has nothing to configure.
      expect(canDeleteUnconfiguredProvider(
         { adapterId: null, integrationType: "MANUAL" }, [],
      )).toBe(true);
      expect(tab).toContain("canDeleteUnconfiguredProvider(provider, status ? providers : null)");
   });

   it("8 configured provider does not show Delete; unknown status hides it", () => {
      expect(canDeleteUnconfiguredProvider(
         { adapterId: "pathao", integrationType: "API" },
         [{ provider: "pathao", configured: true }],
      )).toBe(false);
      expect(canDeleteUnconfiguredProvider(
         { adapterId: "pathao", integrationType: "API" }, null,
      )).toBe(false);
   });

   it("9 deleting eligible provider removes only its entry, history preserved", () => {
      expect(route).toContain("tx.courierProvider.delete");
      expect(route).not.toMatch(/courierShipment\.delete|order\.delete|auditLog\.delete|courierShipmentEvent\.delete/);
      expect(route).toContain('"provider_deleted"');
      expect(deleteFn).toContain("setDynamicProviders((prev) => prev.filter");
      expect(deleteFn).toContain("loadProviders()");
   });

   it("10 unsafe deletion is blocked (configured or referenced)", () => {
      expect(route).toContain("health.effectiveConfigured");
      expect(route).toContain('code: "COURIER_PROVIDER_CONFIGURED"');
      expect(route).toContain("providerReferenceCount");
      expect(route).toContain("cannot be deleted. Deactivate it instead.");
      expect(route).toContain("status: 409");
      // Failure is surfaced inline, never silently swallowed.
      expect(deleteFn).toContain("setDeleteError");
      expect(tab).toContain("deleteError.message");
   });

   it("11 successful deletion has no confirmation or success message", () => {
      expect(tab).not.toContain("deleteTarget");
      expect(tab).not.toContain('title="Delete Courier"');
      expect(deleteFn).not.toContain("toast.success");
      expect(deleteFn).not.toContain("toast.error");
      expect(deleteFn).not.toContain("confirm(");
      expect(tab).not.toMatch(/toast\.success\(`\$\{provider\.name\} deleted/);
   });
});

// Activity Records must use CustomTable's existing built-in filter
// mechanism: the `filter` render prop (forwarded as `customFilter`
// to Filter.tsx, which renders it in the table toolbar) — the same
// pattern Orders/Audit Logs use. FilterData has no courier
// category/provider fields and its data/onChange are the shared
// filter store, so Activity passes `filter={() => ...}` with local
// table state (precedent: CustomerTable, Stock MovementsTab) and
// opts out of shared chips/search. No separate toolbar, no
// duplicates, no shared-component change.
describe("activity records built-in CustomTable filter props", () => {
   const tableJsx = segment("<CustomTable", "columns={[");
   const controls = segment(
      "const activityFilterControls",
      "const loadPickupLocations",
   );

   it("uses existing CustomTable only — no DataGrid or recreated table", () => {
      expect(tab).toContain('import CustomTable from "@src/components/Table"');
      expect(tab.match(/<CustomTable/g)).toHaveLength(1);
      expect(tab).not.toContain("@mui/x-data-grid");
      expect(tab).not.toContain("<DataGrid");
   });

   it("built-in mechanism: filter prop forwards to Filter toolbar slot", () => {
      // CustomTable interface + forwarding.
      expect(customTable).toContain("filter?: (");
      expect(customTable).toContain("data: FilterData,");
      expect(customTable).toContain("customFilter={filter}");
      expect(customTable).toContain("hideSharedFilterChips={hideSharedFilterChips}");
      // Filter renders the slot in its toolbar actions row.
      expect(tableFilter).toContain("customFilter(filterQueryData, (updated) => {");
      // FilterData carries no courier category/provider fields, so
      // typed shared-store filtering cannot express these filters.
      const filterData = tableFilter.slice(
         tableFilter.indexOf("export type FilterData"),
         tableFilter.indexOf("export type ExportTableConfig"),
      );
      expect(filterData).not.toContain("category");
      expect(filterData).not.toContain("provider");
   });

   it("table filters pass through the filter prop with table-local state", () => {
      expect(tableJsx).toContain("hideSearch");
      expect(tableJsx).toContain("hideSharedFilterChips");
      expect(tableJsx).toContain("loading={activityLoading}");
      expect(tableJsx).toContain("filter={() => activityFilterControls({");
      expect(tableJsx).toContain("category: activityCategory");
      expect(tableJsx).toContain("provider: activityProvider");
      expect(tableJsx).toContain("from: activityFrom");
      expect(tableJsx).toContain("to: activityTo");
      expect(tableJsx).toContain("filtersActive: activityFiltersActive");
      expect(tableJsx).toContain("loadActivity(0, next)");
      // Never the shared store / Order filter data.
      expect(tab).not.toContain("useFilterQuery");
      expect(tab).not.toContain("setFilterQueryData");
      expect(tab).not.toContain("orderData");
   });

   it("slot renders category, provider, date range and clear — no duplicates", () => {
      expect(controls).toContain("ACTIVITY_CATEGORY_OPTIONS");
      expect(controls).toContain("activityProviderOptions");
      expect(controls).toContain("<DateRangePickerCustom");
      expect(controls).toContain("Clear filters");
      // Exactly two renderings of the shared controls: the graph
      // filter area and the table's built-in slot. No separate
      // manually-placed table toolbar.
      expect(tab.match(/activityFilterControls\(\{/g)).toHaveLength(2);
      expect(tab).not.toContain("Activity Filters");
   });

   it("graph and table requests/pagination use only their own state", () => {
      // Table loader defaults to table state, pages 20 at a time.
      expect(tableLoader).toContain("next?.category ?? activityCategory");
      expect(tableLoader).toContain("next?.provider ?? activityProvider");
      expect(tableLoader).toContain("activityParams(filters, 20, offset)");
      expect(tableLoader).not.toContain("graphCategory");
      // Graph loader defaults to graph state, summary-only request.
      expect(graphLoader).toContain("next?.category ?? graphCategory");
      expect(graphLoader).toContain("next?.provider ?? graphProvider");
      expect(graphLoader).toContain("activityParams(filters, 1, 0)");
      expect(graphLoader).not.toContain("activityCategory");
      // Load More paginates table records only.
      expect(tab).toContain("loadActivity(activity.length)");
      expect(tab).toContain("activity.length < activityTotal");
   });

   it("orders table keeps built-in filter pattern and Status filter", () => {
      expect(orderTable).toContain("filter={(data, onChange) =>");
      expect(orderTable).toContain("orderData: { status:");
      expect(orderTable).not.toContain("hideSharedFilterChips");
      // Opt-outs default off: shared behavior unchanged for others.
      expect(customTable).toContain("hideSharedFilterChips = false");
      expect(tableFilter).toContain("hideSharedFilterChips = false");
      expect(tableFilter).toContain("{!hideSharedFilterChips && (");
   });
});
