import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { canDeleteUnconfiguredProvider } from "../src/lib/courierSubmission";

const tab = readFileSync("src/Pages/admin/Settings/Tabs/CourierTab.tsx", "utf8");
const route = readFileSync("src/app/api/courier/providers/[id]/route.ts", "utf8");
const orderTable = readFileSync("src/Pages/admin/Order/Table.tsx", "utf8");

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
   it("1 Activity Logs icon uses theme primary, button otherwise unchanged", () => {
      expect(tab).toContain("const activityLogsButtonSx");
      expect(tab).toContain('color: "primary.main"');
      expect(tab).toContain("...iconActionButtonSx");
      expect(tab).toContain('sx={activityLogsButtonSx}');
      expect(tab).toContain('startIcon={<Icon icon="solar:history-bold-duotone" size="18px" />}');
      // Add Courier keeps the shared style (no primary icon override).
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
