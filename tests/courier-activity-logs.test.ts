import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import {
   buildCourierActivity,
   courierSwitchChanges,
   redactActivityText,
   COURIER_SWITCH_KEYS,
} from "../src/lib/courier/activityLog";
import {
   logConnectionTestActivity,
   logCourierSwitchChanges,
   logProviderActivity,
   logProviderDeleteBlocked,
   providerChangedFields,
} from "../src/lib/courier/activityAudit";
import { COURIER_BOOKING_SETTING_KEYS } from "../src/lib/courier/config";
import { COURIER_MODULE_ENABLED_KEY } from "../src/lib/courierSubmission";

const route = readFileSync("src/app/api/courier/activity/route.ts", "utf8");
const tab = readFileSync("src/Pages/admin/Settings/Tabs/CourierTab.tsx", "utf8");
const providersRoute = readFileSync("src/app/api/courier/providers/route.ts", "utf8");
const providerIdRoute = readFileSync("src/app/api/courier/providers/[id]/route.ts", "utf8");
const testConnectionRoute = readFileSync("src/app/api/courier/test-connection/route.ts", "utf8");
const settingsRoute = readFileSync("src/app/api/settings/route.ts", "utf8");
const automationRoute = readFileSync("src/app/api/courier/automation/route.ts", "utf8");

let seq = 0;
function audit(over: Record<string, unknown> = {}) {
   seq += 1;
   return {
      id: `a${seq}`,
      action: "UPDATE",
      entityType: "COURIER_SHIPMENT",
      entityId: "ship1",
      entityCustomId: "ORD_1",
      actorLabel: "Admin User",
      summary: "Courier activity",
      changes: null,
      createdAt: "2026-12-10T10:00:00.000Z",
      ...over,
   };
}
function event(over: Record<string, unknown> = {}) {
   seq += 1;
   return {
      id: `e${seq}`,
      type: "BOOKED",
      providerStatus: "In Transit",
      shipmentId: "ship1",
      createdAt: "2026-12-10T10:00:01.000Z",
      shipment: {
         id: "ship1",
         provider: "steadfast",
         merchantRef: "ORD_1",
         order: { orderId: "ORD_1" },
      },
      ...over,
   };
}
const build = (auditRows: any[], events: any[] = [], extra: any = {}) =>
   buildCourierActivity({ events, auditRows, limit: 100, offset: 0, ...extra });

describe("Deferred Batch 1 courier activity logs", () => {
   it("1 relevant ORDER history included (manual courier change, generic summary)", () => {
      const r = build([
         audit({
            entityType: "ORDER", entityId: "o1", entityCustomId: "ORD_9",
            summary: "Order ORD_9 updated",
            changes: {
               courier: { from: null, to: "Steadfast" },
               status: { from: "PENDING", to: "CONFIRMED" },
            },
         }),
         audit({
            entityType: "ORDER", entityId: "o2", entityCustomId: "ORD_10",
            summary: "Order ORD_10 updated",
            changes: { courierTrackingCode: { from: null, to: "TRK1" } },
         }),
      ]);
      expect(r.total).toBe(2);
      const assignment = r.entries.find((e) => e.reference === "ORD_9")!;
      expect(assignment).toMatchObject({
         category: "assignment", provider: "steadfast", actor: "Admin User",
      });
      expect(assignment.label).toContain("assigned");
      // The non-courier status change in the same row is not exposed.
      expect(assignment.label).not.toContain("CONFIRMED");
      expect(r.entries.find((e) => e.reference === "ORD_10")?.category).toBe("shipment");
   });

   it("2 relevant SETTING history included (generic diff + dedicated switch row)", () => {
      const r = build([
         audit({
            entityType: "SETTING", entityId: "default", entityCustomId: null,
            summary: "Store settings updated",
            changes: {
               customConfig: {
                  from: JSON.stringify({ defaultCourierName: "Pathao", theme: "dark" }),
                  to: JSON.stringify({ defaultCourierName: "Steadfast", theme: "dark" }),
               },
            },
         }),
         audit({
            entityType: "SETTING", entityId: "courier-switches", entityCustomId: null,
            summary: "Courier switch changed",
            createdAt: "2026-12-10T11:00:00.000Z",
            changes: {
               operation: "courier_switch_change",
               switches: { courierBookingEnabledPathao: { from: false, to: true } },
            },
         }),
      ]);
      expect(r.total).toBe(2);
      expect(r.entries[0]).toMatchObject({ category: "switch", provider: "pathao" });
      expect(r.entries[0].label).toContain("courierBookingEnabledPathao on");
      expect(r.entries[1].category).toBe("settings");
      expect(r.entries[1].label).toContain("defaultCourierName");
      expect(r.entries[1].label).not.toContain("Steadfast");
   });

   it("3 unrelated ORDER/SETTING/other history excluded", () => {
      const r = build([
         audit({
            entityType: "ORDER", summary: "Order ORD_1 updated",
            changes: { total: { from: 100, to: 200 }, paymentStatus: { from: "UNPAID", to: "PAID" } },
         }),
         audit({
            entityType: "ORDER", summary: "Order ORD_1 status changed from PENDING to CONFIRMED",
            action: "STATUS_CHANGE",
            changes: { status: { from: "PENDING", to: "CONFIRMED" } },
         }),
         audit({
            entityType: "SETTING", entityId: "default", summary: "Store settings updated",
            changes: { storeName: { from: "A", to: "B" } },
         }),
         audit({
            entityType: "SETTING", entityId: "default", summary: "Store settings updated",
            changes: {
               customConfig: {
                  from: JSON.stringify({ themeMode: "dark", courierReconcileLock: { owner: "x" } }),
                  to: JSON.stringify({ themeMode: "light", courierReconcileLock: { owner: "y" } }),
               },
            },
         }),
         audit({ entityType: "SETTING", entityId: "quick-replies", summary: "Quick replies updated", changes: { operation: "quick_replies" } }),
         audit({ entityType: "USER", summary: "User updated", changes: { courier: { from: null, to: "Steadfast" } } }),
         audit({ entityType: "PRODUCT", summary: "Product updated", changes: null }),
      ]);
      expect(r.total).toBe(0);
      expect(r.entries).toEqual([]);
   });

   it("4 assignment, bulk, recommendation and automation history included", () => {
      const r = build([
         audit({
            entityType: "ORDER", entityCustomId: "ORD_2",
            summary: "Automatic courier assignment: Pathao. Matched assignment rule r1.",
            changes: { provider: "pathao", operation: "assignment_auto", reason: "Matched assignment rule r1." },
         }),
         audit({
            entityType: "ORDER", entityCustomId: "ORD_3",
            summary: "Order ORD_3 courier set to REDX (bulk)",
            changes: { courier: { from: null, to: "REDX" }, courierStatus: { from: null, to: "In Courier" } },
         }),
         audit({
            entityType: "SETTING", entityId: "courier-automation", entityCustomId: null,
            summary: "Courier recommendation generated: Steadfast",
            changes: { operation: "recommendation_generated", eligible: ["steadfast", "pathao"] },
         }),
         audit({
            entityType: "SETTING", entityId: "courier-automation", entityCustomId: null,
            summary: "Courier automation settings updated",
            changes: {
               operation: "automation_settings", recommendationEnabled: true,
               assignmentEnabled: false, autoRetryEnabled: false, trackingSyncEnabled: false,
               changedSwitches: { "courierAutomation.recommendationEnabled": { from: false, to: true } },
            },
         }),
      ]);
      expect(r.total).toBe(4);
      expect(r.entries.map((e) => e.category).sort()).toEqual(
         ["assignment", "assignment", "automation", "recommendation"],
      );
      expect(r.entries.find((e) => e.category === "recommendation")?.provider).toBe("steadfast");
      expect(r.entries.find((e) => e.reference === "ORD_3")?.label).toContain("(bulk)");
   });

   it("5 duplicate source events removed (event+audit pair, exact dup, generic+dedicated switch)", () => {
      const bookedAudit = audit({
         summary: "Booked Steadfast shipment ORD_1 (consignment C1)",
         changes: { provider: "steadfast", operation: "booked", merchantRef: "ORD_1" },
      });
      const r = build([bookedAudit, { ...bookedAudit }], [event()]);
      expect(r.total).toBe(1);
      expect(r.entries[0]).toMatchObject({
         source: "audit", actor: "Admin User",
         provider: "steadfast", providerStatus: "In Transit", reference: "ORD_1",
      });

      // Explicit stable linkage pairs regardless of timestamp distance.
      const linked = build(
         [audit({
            summary: "Booked Steadfast shipment ORD_1",
            createdAt: "2026-12-11T10:00:00.000Z",
            changes: { provider: "steadfast", operation: "booked", sourceEventId: "evt-42" },
         })],
         [event({ id: "evt-42" })],
      );
      expect(linked.total).toBe(1);

      // Generic settings row + dedicated switch row from one save.
      const at = "2026-12-10T12:00:00.000Z";
      const switches = build([
         audit({
            entityType: "SETTING", entityId: "default", entityCustomId: null, createdAt: at,
            summary: "Store settings updated",
            changes: {
               customConfig: {
                  from: JSON.stringify({ courierLiveBookingEnabled: false }),
                  to: JSON.stringify({ courierLiveBookingEnabled: true }),
               },
            },
         }),
         audit({
            entityType: "SETTING", entityId: "courier-switches", entityCustomId: null, createdAt: at,
            summary: "Courier switch changed",
            changes: {
               operation: "courier_switch_change",
               switches: { courierLiveBookingEnabled: { from: false, to: true } },
            },
         }),
      ]);
      expect(switches.total).toBe(1);
      expect(switches.entries[0].category).toBe("switch");
   });

   it("6 distinct legitimate events remain", () => {
      const statusPair = (hour: string, status: string) => ({
         auditRow: audit({
            summary: `Steadfast shipment ORD_1 status: ${status}`,
            createdAt: `2026-12-10T${hour}:00:00.000Z`,
            changes: { provider: "steadfast", operation: "status_changed" },
         }),
         evt: event({
            type: "STATUS_CHANGED", providerStatus: status,
            createdAt: `2026-12-10T${hour}:00:01.000Z`,
         }),
      });
      const p1 = statusPair("10", "In Transit");
      const p2 = statusPair("14", "Delivered");
      const r = build(
         [
            p1.auditRow, p2.auditRow,
            // Unpaired audit (COD has an event pair normally; this
            // one has none in the window) and an unpaired event
            // must both survive.
            audit({
               summary: "COD settlement entered (unverified) for ORD_1",
               createdAt: "2026-12-10T16:00:00.000Z",
               changes: { operation: "cod_settlement_recorded" },
            }),
            audit({
               entityType: "ORDER", entityCustomId: "ORD_7",
               summary: "Automatic courier assignment: Pathao. Rule.",
               createdAt: "2026-12-10T17:00:00.000Z",
               changes: { provider: "pathao", operation: "assignment_auto" },
            }),
            audit({
               entityType: "ORDER", entityCustomId: "ORD_8",
               summary: "Automatic courier assignment: Pathao. Rule.",
               createdAt: "2026-12-10T17:05:00.000Z",
               changes: { provider: "pathao", operation: "assignment_auto" },
            }),
         ],
         [
            p1.evt, p2.evt,
            event({ type: "WEBHOOK_DUPLICATE", createdAt: "2026-12-10T15:00:00.000Z" }),
         ],
      );
      // 2 status entries (each pair merged) + COD audit +
      // duplicate-webhook event + 2 assignments.
      expect(r.total).toBe(6);
      expect(r.entries.filter((e) => e.type === "status_changed")).toHaveLength(2);
      expect(r.entries.filter((e) => e.category === "assignment")).toHaveLength(2);
   });

   it("7 provider test/configuration/switch audit events persisted", async () => {
      const rows: any[] = [];
      const tx = { auditLog: { create: async ({ data }: any) => { rows.push(data); } } };
      const actor = { id: "u1", label: "Admin User" };
      const provider = {
         id: "p1", name: "Steadfast", adapterId: "steadfast",
         integrationType: "API", isActive: false,
         supportPhone: "01712345678", supportEmail: "help@example.com",
      };
      await logProviderActivity(tx, actor, provider, "provider_created", ["name", "integrationType"]);
      await logProviderActivity(tx, actor, { ...provider, isActive: true }, "provider_activated", ["isActive"]);
      await logProviderActivity(tx, actor, provider, "provider_updated", ["deliveryConfig"]);
      await logProviderActivity(tx, actor, provider, "provider_deleted");
      await logProviderDeleteBlocked(actor, provider, 3, undefined, tx);
      await logConnectionTestActivity(actor, "steadfast", true, null, undefined, tx);
      await logConnectionTestActivity(actor, "pathao", false, "NOT_CONFIGURED", undefined, tx);

      expect(rows.map((r) => r.changes.operation)).toEqual([
         "provider_created", "provider_activated", "provider_updated",
         "provider_deleted", "provider_delete_blocked",
         "connection_test", "connection_test",
      ]);
      expect(rows.every((r) => r.entityType === "COURIER_PROVIDER")).toBe(true);
      expect(rows[5].changes).toMatchObject({ verified: true });
      expect(rows[6].changes).toMatchObject({ verified: false, code: "NOT_CONFIGURED" });
      // Contact details / secrets never enter the audit payload.
      const serialized = JSON.stringify(rows);
      expect(serialized).not.toContain("01712345678");
      expect(serialized).not.toContain("help@example.com");

      // Switch audit: only on actual change.
      const before = rows.length;
      expect(await logCourierSwitchChanges(tx, actor,
         { courierLiveBookingEnabled: false }, { courierLiveBookingEnabled: false })).toEqual([]);
      expect(rows.length).toBe(before);
      const changed = await logCourierSwitchChanges(tx, actor,
         { courierLiveBookingEnabled: false, courierAutomation: { assignmentEnabled: false } },
         { courierLiveBookingEnabled: true, courierAutomation: { assignmentEnabled: true } });
      expect(changed.sort()).toEqual([
         "courierAutomation.assignmentEnabled", "courierLiveBookingEnabled",
      ]);
      expect(rows[rows.length - 1]).toMatchObject({
         entityType: "SETTING", entityId: "courier-switches",
      });

      // Changed-field detection is by name only.
      expect(providerChangedFields(
         { name: "A", deliveryConfig: { defaultCharge: 60 }, isActive: false },
         { name: "A", deliveryConfig: { defaultCharge: 80 }, isActive: true },
      )).toEqual(["deliveryConfig"]);

      // Writers are wired into the real routes.
      expect(providersRoute).toContain("logProviderActivity");
      expect(providerIdRoute).toContain("logProviderDeleteBlocked");
      expect(providerIdRoute).toContain("provider_activated");
      expect(testConnectionRoute).toContain("logConnectionTestActivity");
      expect(settingsRoute).toContain("logCourierSwitchChanges");
      expect(automationRoute).toContain("changedSwitches");
   });

   it("8 phone and email redaction in free text", () => {
      expect(redactActivityText("call 01712345678 now")).toBe("call [phone] now");
      expect(redactActivityText("call +8801712345678")).toContain("[phone]");
      expect(redactActivityText("call 880 1712-345678")).toContain("[phone]");
      expect(redactActivityText("mail admin@example.com please")).toBe("mail [email] please");
      const r = build([
         audit({
            actorLabel: "admin@example.com",
            summary: "Assignment note: reach 01812345678 or ops@example.com",
            entityType: "ORDER", entityCustomId: "ORD_5",
            changes: { provider: "pathao", operation: "assignment_override" },
         }),
      ], [event({ providerStatus: "Hub 01912345678" })]);
      const serialized = JSON.stringify(r);
      expect(serialized).not.toContain("01812345678");
      expect(serialized).not.toContain("01912345678");
      expect(serialized).not.toContain("example.com");
      expect(serialized).toContain("[phone]");
      expect(redactActivityText("x".repeat(500))!.length).toBeLessThanOrEqual(200);
   });

   it("9 sensitive payloads and credentials excluded from responses", () => {
      const secret = "TESTREDACTME1234567890abcdefghij";
      const r = build([
         audit({
            entityType: "COURIER_CREDENTIAL", entityId: "steadfast", entityCustomId: null,
            summary: `Steadfast courier credentials updated token=${secret}`,
            changes: {
               provider: "steadfast", operation: "credentials_updated",
               updatedKeys: ["STEADFAST_API_KEY"], leaked: secret,
            },
         }),
         audit({
            entityType: "SETTING", entityId: "default", entityCustomId: null,
            summary: "Store settings updated",
            changes: {
               customConfig: {
                  from: JSON.stringify({ defaultCourierNote: "old" }),
                  to: JSON.stringify({ defaultCourierNote: secret }),
               },
            },
         }),
      ]);
      const serialized = JSON.stringify(r);
      expect(serialized).not.toContain(secret);
      expect(serialized).not.toContain("changes");
      expect(serialized).not.toContain("detail");
      for (const entry of r.entries) {
         expect(Object.keys(entry).sort()).toEqual([
            "actor", "category", "createdAt", "id", "label", "provider",
            "providerStatus", "reference", "result", "source", "type",
         ]);
      }
      // Route: event detail + ip/user-agent never selected;
      // changes selected only for classification.
      expect(route).not.toMatch(/detail: true|ipAddress: true|userAgent: true/);
      expect(route).toContain("changes: true");
   });

   it("10 admin authorization and rate limiting enforced, GET-only", () => {
      expect(route).toContain("requireAdmin");
      expect(route).toContain("courierRateLimit");
      expect(route.indexOf("requireAdmin")).toBeLessThan(route.indexOf("prisma.auditLog"));
      expect(route).not.toMatch(/export async function (POST|PUT|PATCH|DELETE)/);
      expect(route).toContain("Unknown activity category");
      expect(route).toContain("Invalid activity date range");
   });

   it("11 filtering and pagination are stable", () => {
      const rows = Array.from({ length: 30 }, (_, i) => audit({
         entityType: i % 3 === 0 ? "ORDER" : "COURIER_SHIPMENT",
         entityCustomId: `ORD_${i}`,
         summary: i % 3 === 0
            ? "Automatic courier assignment: Pathao. Rule."
            : `Booked shipment ORD_${i}`,
         changes: i % 3 === 0
            ? { provider: "pathao", operation: "assignment_auto" }
            : { provider: "steadfast", operation: `op_${i}` },
         createdAt: new Date(Date.UTC(2026, 11, 10, 10, i)).toISOString(),
      }));
      const page1 = build(rows, [], { limit: 20, offset: 0 });
      const page2 = build(rows, [], { limit: 20, offset: 20 });
      expect(page1.total).toBe(30);
      expect(page1.entries).toHaveLength(20);
      expect(page1.hasMore).toBe(true);
      expect(page2.entries).toHaveLength(10);
      expect(page2.hasMore).toBe(false);
      const ids = [...page1.entries, ...page2.entries].map((e) => e.id);
      expect(new Set(ids).size).toBe(30);
      // Newest first.
      expect(page1.entries[0].reference).toBe("ORD_29");

      const assignments = build(rows, [], { filters: { category: "assignment" } });
      expect(assignments.total).toBe(10);
      expect(assignments.entries.every((e) => e.category === "assignment")).toBe(true);
      const pathao = build(rows, [], { filters: { provider: "Pathao" } });
      expect(pathao.total).toBe(10);
      const ranged = build(rows, [], {
         filters: { from: "2026-12-10T10:10:00.000Z", to: "2026-12-10T10:19:00.000Z" },
      });
      expect(ranged.total).toBe(10);
      // A multi-provider switch row matches each provider filter.
      const multiSwitch = build([audit({
         entityType: "SETTING", entityId: "courier-switches", entityCustomId: null,
         summary: "Courier switch changed",
         changes: {
            operation: "courier_switch_change",
            switches: {
               courierBookingEnabledPathao: { from: false, to: true },
               courierBookingEnabledRedx: { from: false, to: true },
            },
         },
      })], [], { filters: { provider: "redx" } });
      expect(multiSwitch.total).toBe(1);
      const truncated = build(rows, [], { sourceTruncated: true });
      expect(truncated.truncated).toBe(true);
      expect(build(rows).truncated).toBe(false);
   });

   it("switch key list stays pinned to config; defaults unchanged", () => {
      expect([...COURIER_SWITCH_KEYS].sort()).toEqual(
         [...COURIER_BOOKING_SETTING_KEYS, COURIER_MODULE_ENABLED_KEY].sort(),
      );
      expect(courierSwitchChanges({}, {})).toEqual({});
      expect(courierSwitchChanges({}, { courierModuleEnabled: false })).toEqual({
         courierModuleEnabled: { from: true, to: false },
      });
      // Live booking still defaults OFF: enabling is a change,
      // staying unset is not.
      expect(courierSwitchChanges({}, { courierLiveBookingEnabled: true })).toEqual({
         courierLiveBookingEnabled: { from: false, to: true },
      });
   });

   it("summary graphs aggregate filtered persisted entries only", () => {
      const rows = [
         audit({ id: "s1", entityType: "COURIER_PROVIDER", summary: "Provider Steadfast created", createdAt: "2026-12-09T10:00:00.000Z" }),
         audit({ id: "s2", entityType: "COURIER_PROVIDER", summary: "Provider Steadfast updated", createdAt: "2026-12-10T10:00:00.000Z" }),
      ];
      const out = build(rows);
      expect(out.summary.byDay).toEqual([
         { date: "2026-12-09", count: 1 },
         { date: "2026-12-10", count: 1 },
      ]);
      expect(out.summary.byCategory).toContainEqual({ category: "provider", count: 2 });
      expect(out.summary.byProvider.reduce((n, r) => n + r.count, 0)).toBe(out.total);
      const filtered = build(rows, [], { filters: { category: "shipment" } });
      expect(filtered.summary.byDay).toEqual([]);
      expect(filtered.total).toBe(0);
   });

   it("activity UI exposes filters and honest coverage states", () => {
      expect(tab).toContain("ACTIVITY_CATEGORY_OPTIONS");
      expect(tab).toContain("Clear filters");
      expect(tab).toContain("No courier activity matches these filters.");
      expect(tab).toContain("Partial coverage");
      expect(tab).toContain("scanned window");
      expect(tab).toContain("Loading activity");
      expect(tab).toContain("Load more");
      expect(tab).toContain("ReactApexChart");
      expect(tab).toContain("CustomTable");
      expect(tab).toContain("CustomCard");
      expect(tab).not.toContain('"api-configuration"');
      expect(tab).not.toContain('id="courier-notifications"');
      expect(tab).toContain("DateRangePickerCustom");
      expect(tab).not.toContain('type="date"');
      // Courier Report: Overview summary + Activity Logs inline
      // in one section — no modal, no Activity Logs button, no
      // horizontal track/snap/panel navigation.
      expect(tab).toContain('id="courier-report"');
      expect(tab).toContain('<SectionHeader title="Courier Report" />');
      expect(tab).not.toContain('id="courier-overview"');
      expect(tab).not.toContain('title="Overview"');
      expect(tab).not.toContain("activityOpen");
      expect(tab).not.toContain("Courier Activity Logs");
      expect(tab).not.toContain('overflowX: "auto"');
      expect(tab).not.toContain("scrollSnapType");
      expect(tab).not.toContain("scrollActivityPanels");
      expect(tab).not.toContain("activityPanelSx");
      // Summary cards render before Activity Logs, which renders
      // before the Activity Records table, all inside the report.
      const report = tab.slice(tab.indexOf('id="courier-report"'),
         tab.indexOf('id="courier-providers"'));
      expect(report.indexOf("overview.map")).toBeLessThan(report.indexOf(">Activity Logs<"));
      expect(report.indexOf(">Activity Logs<")).toBeLessThan(report.indexOf("Activity Records"));
      expect(report).toContain("Graph filters");
      expect(report).toContain("<CustomTable");
      // Loaded once on mount, not on a modal-open click.
      expect(tab).toContain("void loadActivity(0);\n      void loadGraphActivity();");
      // Category/provider/date filters live in CustomTable's
      // built-in filter slot, not a separate filter panel.
      expect(tab).toContain("filter={() => activityFilterControls({");
      expect(tab).not.toContain("Activity Filters");
      // Add Courier icon button uses MUI startIcon shared spacing;
      // the Activity Logs button is gone (inline in Courier Report).
      expect(tab).not.toContain("solar:history-bold-duotone");
      expect(tab).toContain('startIcon={<Icon icon="solar:add-circle-bold" size="18px"');
      expect(tab).toContain("iconActionButtonSx");
      expect(tab).not.toContain("COURIER_SECTIONS");
      expect(tab).not.toContain("scrollIntoView");
      for (const id of ["report","providers","general","live-booking","pickup-warehouse","cod-charges","tracking-status"])
         expect(tab).toContain(`id="courier-${id}"`);
   });
});
