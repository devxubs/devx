import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { providerTrackingView, courierNotificationView, COURIER_RELATED_NOTIFICATION_EVENTS } from "../src/lib/courierSubmission";
import { SYNC_CHANNELS } from "../src/lib/courier/syncHealth";
import { NOTIFICATION_EVENTS, resolveNotificationPrefs } from "../src/lib/notificationPrefs";
import { buildCourierActivity, redactActivityText } from "../src/lib/courier/activityLog";
const tab = readFileSync("src/Pages/admin/Settings/Tabs/CourierTab.tsx", "utf8");
const route = readFileSync("src/app/api/courier/activity/route.ts", "utf8");
describe("Batch F tracking, notifications, activity", () => {
  it("1 tracking display matches SYNC_CHANNELS metadata", () => {
    for (const row of providerTrackingView()) {
      const c = (SYNC_CHANNELS as any)[row.adapterId];
      expect(row.tracking === "supported").toBe(c.tracking);
      expect(row.sync === "unsupported").toBe(!c.polling && !c.webhook);
      expect(row.sync === "webhook+polling").toBe(c.webhook && c.polling);
    }
  });
  it("2 unsupported tracking clearly identified (Taratari)", () => {
    const t = providerTrackingView().find(r => r.adapterId === "taratari")!;
    expect(t.tracking).toBe("unsupported"); expect(t.sync).toBe("unsupported");
    expect(tab).toContain("No tracking");
    expect(tab).toContain("create-only");
  });
  it("3 no fabricated ETA/tracking data", () => {
    expect(providerTrackingView().every(r => r.eta === "unavailable")).toBe(true);
    expect(tab).toContain("ETA unavailable");
    expect(tab).not.toMatch(/etaDays|estimatedDelivery|deliveryDate/);
  });
  it("4 only genuinely supported notification events exposed", () => {
    // Deferred Batch 2: courier events now have real producers
    // and default OFF (opt-in).
    const courierEvents = NOTIFICATION_EVENTS.filter(e => e.key.startsWith("courier."));
    expect(courierEvents.length).toBe(8);
    expect(courierEvents.every(e => e.available && e.defaultOff)).toBe(true);
    for (const { key } of COURIER_RELATED_NOTIFICATION_EVENTS) {
      const def = NOTIFICATION_EVENTS.find(e => e.key === key)!;
      expect(def.available).toBe(true);
    }
    expect(tab).not.toContain('id="courier-notifications"');
      expect(tab).not.toContain("courierNotificationView");
  });
  it("5 notification keys/values preserved via resolved prefs", () => {
    const prefs = resolveNotificationPrefs({ notificationPrefs: { events: { "courier.booked": { toast: true, browser: true } } } });
    const view = courierNotificationView(prefs.events);
    expect(view.find(v => v.key === "courier.booked")).toMatchObject({ toastEnabled: true, browserEnabled: true });
    // Untouched courier events default OFF.
    expect(view.find(v => v.key === "courier.delivered")).toMatchObject({ toastEnabled: false, browserEnabled: false });
    // Read-only here: no writes to notificationPrefs from CourierTab.
    expect(tab).not.toContain('onConfigChange("notificationPrefs"');
  });
  it("6 activity uses persisted records only, merged+sorted", () => {
    const r = buildCourierActivity({
      events: [{ id: "1", type: "BOOKED", providerStatus: "In Transit", createdAt: "2026-12-10T10:00:00Z", shipment: { provider: "steadfast", merchantRef: "ORD_1", order: { orderId: "ORD_1" } } }],
      auditRows: [{ id: "2", action: "UPDATE", entityType: "COURIER_CREDENTIAL", entityCustomId: null, summary: "Steadfast credentials updated", createdAt: "2026-12-10T11:00:00Z" }],
      limit: 20, offset: 0,
    });
    expect(r.total).toBe(2);
    expect(r.entries[0].source).toBe("audit");
    expect(r.entries[1]).toMatchObject({ provider: "steadfast", reference: "ORD_1", result: "recorded" });
  });
  it("7 activity API enforces admin authorization + rate limit", () => {
    expect(route).toContain("requireAdmin");
    expect(route).toContain("courierRateLimit");
    expect(route).not.toMatch(/export async function (POST|PUT|DELETE)/);
  });
  it("8 activity excludes secrets/payloads", () => {
    // Deferred Batch 1: audit `changes` is selected server-side
    // ONLY for courier classification and stripped before the
    // response; event detail / ip / user-agent are never selected.
    expect(route).not.toMatch(/detail: true|ipAddress: true|userAgent: true/);
    const secret = "TESTREDACTME1234567890abcdefghij";
    expect(redactActivityText(`key=${secret}`)).not.toContain(secret);
    const r = buildCourierActivity({ events: [], auditRows: [{ id: "9", action: "UPDATE", entityType: "COURIER_CREDENTIAL", summary: `token: ${secret}`, createdAt: "2026-12-10T11:00:00Z" }], limit: 20, offset: 0 });
    expect(JSON.stringify(r)).not.toContain(secret);
  });
  it("9 empty/loading/pagination states", () => {
    const empty = buildCourierActivity({ events: [], auditRows: [], limit: 20, offset: 0 });
    expect(empty).toMatchObject({ entries: [], total: 0 });
    const many = Array.from({ length: 30 }, (_, i) => ({ id: String(i), type: "SYNC", createdAt: new Date(1700000000000 + i * 1000).toISOString(), shipment: { provider: "redx", merchantRef: "R" + i } }));
    expect(buildCourierActivity({ events: many, auditRows: [], limit: 20, offset: 20 }).entries).toHaveLength(10);
    expect(tab).toContain("Loading activity");
    expect(tab).toContain("No courier activity recorded yet");
    expect(tab).toContain("Load more");
    expect(tab).toContain("Coverage is partial");
  });
  it("10 main Save workflow intact, no separate save in F sections", () => {
    const section = tab.slice(tab.indexOf("courier-tracking-status"));
    expect(section).not.toMatch(/Save Settings|>Save</);
    expect(tab).toContain("onConfigChange");
  });
});
