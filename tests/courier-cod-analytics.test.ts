import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
   aggregateCodAnalytics, buildCodRow, classifyReturn, codRowsToCsv,
   correctSettlement, csvCell, deliveryDurationHours, dhakaDateRange,
   recordSettlement, resolveDiscrepancy, sanitizeCodText,
   settlementStatusFor, settlementTotals, COD_SETTLEMENT_EVENT,
} from "@src/lib/courier/codAnalytics";
import { resolveBookingSwitches } from "@src/lib/courier/config";

// Phase 7 COD & analytics: no fabricated metrics.

const settle = (key: string, detail: any, at = "2026-12-09T10:00:00Z") => ({
   type: COD_SETTLEMENT_EVENT, createdAt: at,
   detail: { settlementKey: key, unverified: true, ...detail },
});
function ship(over: any = {}) {
   return {
      id: "s1", provider: "steadfast", merchantRef: "ORD_1",
      consignmentId: "C1", bookingState: "BOOKED",
      shipmentState: "Delivered", codAmount: 1000, deliveryCharge: null,
      bookedAt: "2026-12-01T00:00:00Z", createdAt: "2026-12-01T00:00:00Z",
      order: { orderId: "ORD_1" },
      events: [{ type: "STATUS_CHANGED", createdAt: "2026-12-03T12:00:00Z",
                 detail: { appliedState: "Delivered" } }],
      ...over,
   };
}

describe("aggregation honesty", () => {
   it("delivered != collected != remitted; missing is null not zero", () => {
      const r = aggregateCodAnalytics([ship()]);
      expect(r.overview.deliveredExpectedCod.total).toBe(1000);
      expect(r.overview.collectedEntered.total).toBeNull();
      expect(r.overview.remittedEntered.total).toBeNull();
      expect(r.overview.collectedEntered.missingCount).toBe(1);
      expect(r.rows[0].settlementStatus).toBe("pending");
      expect(r.rows[0].outstandingKnown).toBeNull();
   });
   it("partial, settled (with reference), unverified (no reference)", () => {
      const partial = ship({ id: "a", events: [...ship().events,
         settle("k1", { remittedAmount: 400, reference: "R1" })] });
      const settled = ship({ id: "b", merchantRef: "ORD_2", events: [...ship().events,
         settle("k2", { collectedAmount: 1000, remittedAmount: 1000, reference: "R2" })] });
      const unver = ship({ id: "c", merchantRef: "ORD_3", events: [...ship().events,
         settle("k3", { remittedAmount: 1000 })] });
      const r = aggregateCodAnalytics([partial, settled, unver]);
      expect(r.rows.map((x) => x.settlementStatus))
         .toEqual(["partial", "settled", "unverified"]);
      expect(r.overview.remittedEntered.total).toBe(2400);
   });
   it("duplicate settlement key counts once; duplicates across shipments flagged", () => {
      const s = ship({ events: [...ship().events,
         settle("dup", { remittedAmount: 1000, reference: "SHARED" }),
         settle("dup", { remittedAmount: 1000, reference: "SHARED" })] });
      expect(settlementTotals(s.events).remitted).toBe(1000);
      const other = ship({ id: "s2", merchantRef: "ORD_9", events: [...ship().events,
         settle("k9", { remittedAmount: 1000, reference: "SHARED" })] });
      const r = aggregateCodAnalytics([s, other]);
      expect(r.discrepancies.some((d) => d.type === "duplicate_reference")).toBe(true);
   });
   it("settlement without delivery and over-remittance are discrepancies", () => {
      const s = ship({ shipmentState: "In Courier", events: [
         settle("k1", { remittedAmount: 1200, reference: "R" })] });
      expect(settlementStatusFor(s, settlementTotals(s.events))).toBe("discrepancy");
      const r = aggregateCodAnalytics([s]);
      expect(r.discrepancies.map((d) => d.type))
         .toContain("settlement_without_delivery");
      expect(r.discrepancies.map((d) => d.type)).toContain("remitted_over");
   });
   it("failed/pending bookings excluded from delivered COD", () => {
      const r = aggregateCodAnalytics([
         ship(), ship({ id: "f", bookingState: "FAILED", shipmentState: null }),
         ship({ id: "p", bookingState: "BOOKING", shipmentState: null })]);
      expect(r.overview.booked).toBe(1);
      expect(r.overview.bookingFailed).toBe(1);
      expect(r.overview.deliveredExpectedCod.total).toBe(1000);
   });
});

describe("charges, duration, ETA, returns, comparison", () => {
   it("reported vs entered-final variance; quoted unavailable; missing charge not zero", () => {
      const s = ship({ deliveryCharge: 60, events: [...ship().events,
         settle("k", { remittedAmount: 1000, reference: "R", finalChargeAmount: 80 })] });
      const r = aggregateCodAnalytics([s, ship({ id: "x", merchantRef: "O2" })]);
      expect(r.overview.charges.reportedAtBooking)
         .toEqual({ total: 60, knownCount: 1, missingCount: 1 });
      expect(r.overview.charges.varianceKnown.total).toBe(20);
      expect(r.overview.charges.quoted).toBeNull();
      expect(r.discrepancies.some((d) => d.type === "charge_variance")).toBe(true);
   });
   it("duration only from bookedAt -> applied-Delivered event", () => {
      expect(deliveryDurationHours(ship())).toBe(60);
      expect(deliveryDurationHours(ship({ events: [] }))).toBeNull();
      expect(deliveryDurationHours(ship({ bookedAt: null }))).toBeNull();
      const r = aggregateCodAnalytics([ship({ events: [] })]);
      expect(r.overview.performance.avgDurationHours).toBeNull();
      expect(r.overview.performance.durationUnavailableCount).toBe(1);
      expect(r.overview.performance.onTime).toBeNull();
      expect(r.overview.performance.eta.available).toBe(false);
   });
   it("return classification customer/RTO/exchange/manual/cancelled", () => {
      const ev = (type: string) => [{ type, createdAt: "2026-12-02T00:00:00Z" }];
      expect(classifyReturn(ship({ shipmentState: "Returned", events: ev("RETURN_REQUESTED") }))).toBe("customer_return");
      expect(classifyReturn(ship({ shipmentState: "Returned", events: [] }))).toBe("rto");
      expect(classifyReturn(ship({ events: ev("EXCHANGE_BOOKED") }))).toBe("exchange");
      expect(classifyReturn(ship({ shipmentState: "Returned", events: ev("RETURN_MANUAL_RECEIVED") }))).toBe("manual");
      expect(classifyReturn(ship({ shipmentState: "Cancelled", events: [] }))).toBe("cancelled");
   });
   it("provider comparison: real metrics, null rates without denominator, no ranking", () => {
      const r = aggregateCodAnalytics([
         ship(), ship({ id: "p", provider: "pathao", merchantRef: "O2",
                        shipmentState: "In Courier", events: [] })]);
      const pathao = r.byProvider.find((x) => x.provider === "pathao")!;
      expect(pathao.deliveredRate).toBeNull();
      expect((pathao as any).rank).toBeUndefined();
      expect((pathao as any).score).toBeUndefined();
   });
});

describe("filters, timezone, CSV", () => {
   it("Asia/Dhaka date bounds", () => {
      const { start, endExclusive } = dhakaDateRange("2026-12-01", "2026-12-01");
      expect(start!.toISOString()).toBe("2026-11-30T18:00:00.000Z");
      expect(endExclusive!.toISOString()).toBe("2026-12-01T18:00:00.000Z");
      // 2026-11-30T19:00Z is 2026-12-01 01:00 in Dhaka -> included.
      const inside = ship({ createdAt: "2026-11-30T19:00:00Z" });
      const outside = ship({ id: "o", merchantRef: "O", createdAt: "2026-11-30T17:00:00Z" });
      const r = aggregateCodAnalytics([inside, outside],
         { from: "2026-12-01", to: "2026-12-01" });
      expect(r.rows).toHaveLength(1);
      expect(() => dhakaDateRange("2026-02-30")).toThrow();
      expect(() => dhakaDateRange("2026-12-02", "2026-12-01")).toThrow();
   });
   it("provider/status/search filters", () => {
      const r = aggregateCodAnalytics(
         [ship(), ship({ id: "p", provider: "pathao", merchantRef: "ORD_77" })],
         { provider: "pathao", settlementStatus: "pending", search: "ord_77" });
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].provider).toBe("pathao");
   });
   it("CSV formula injection neutralized and quoting safe", () => {
      expect(csvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
      expect(csvCell("+cmd")).toBe("'+cmd");
      expect(csvCell("-cmd")).toBe("'-cmd");
      expect(csvCell("@cmd")).toBe("'@cmd");
      expect(csvCell('a,"b"')).toBe('"a,""b"""');
      const csv = codRowsToCsv([buildCodRow(
         ship({ merchantRef: "=evil" }), new Set()) as any]);
      expect(csv).toContain("'=evil");
      expect(csv).toContain("expectedCodBDT");
   });
   it("sanitization strips markup/control/token-like runs", () => {
      expect(sanitizeCodText("<b>hi</b>\u0007 there")).toBe("bhi/b there");
      expect(sanitizeCodText("x".repeat(40))).toBe("[redacted]");
   });
});

/* ---- write services with fake db ---- */
function fakeDb(shipment: any) {
   const state = { events: [...(shipment.events ?? [])], audits: [] as any[],
                   orderStatusTouched: false };
   const tx = {
      $queryRaw: async () => [{ id: shipment.id }],
      courierShipment: { findUnique: async () => ({ ...shipment, events: state.events }) },
      courierShipmentEvent: { create: async ({ data }: any) => {
         state.events.push({ ...data, createdAt: new Date() }); return data; } },
      auditLog: { create: async ({ data }: any) => { state.audits.push(data); } },
      order: { update: async () => { state.orderStatusTouched = true; } },
   };
   return { state, db: { $transaction: async (fn: any) => fn(tx) } };
}
const actor = { id: "admin-1", label: "Admin" };

describe("settlement / reconciliation / correction services", () => {
   it("records settlement + audit, idempotent on repeat key", async () => {
      const { db, state } = fakeDb(ship());
      const input = { shipmentId: "s1", settlementKey: "key-1",
         collectedAmount: 1000, remittedAmount: 1000, reference: "REF1" };
      const first = await recordSettlement(db, input, actor);
      const second = await recordSettlement(db, input, actor);
      expect(first.duplicate).toBe(false);
      expect(second.duplicate).toBe(true);
      expect(state.events.filter((e) => e.type === COD_SETTLEMENT_EVENT)).toHaveLength(1);
      expect(state.audits).toHaveLength(1);
      expect(state.audits[0].actorId).toBe("admin-1");
      expect(state.audits[0].changes.unverified).toBe(true);
      expect(state.orderStatusTouched).toBe(false);
   });
   it("concurrent same-key submissions produce one entry (serialized fake)", async () => {
      // Fake serializes transactions like the FOR UPDATE row lock.
      const { db, state } = fakeDb(ship());
      let chain = Promise.resolve();
      const serialDb = { $transaction: (fn: any) => {
         const run = chain.then(() => db.$transaction(fn));
         chain = run.catch(() => {}); return run; } };
      const input = { shipmentId: "s1", settlementKey: "race-key",
         remittedAmount: 500, reference: "R" };
      const [a, b] = await Promise.all([
         recordSettlement(serialDb, input, actor),
         recordSettlement(serialDb, input, actor)]);
      expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
      expect(state.events.filter((e) => e.type === COD_SETTLEMENT_EVENT)).toHaveLength(1);
   });
   it("validates amounts and requires a key", async () => {
      const { db } = fakeDb(ship());
      await expect(recordSettlement(db,
         { shipmentId: "s1", settlementKey: "key-neg", remittedAmount: -5 }, actor))
         .rejects.toMatchObject({ code: "COD_AMOUNT_INVALID" });
      await expect(recordSettlement(db,
         { shipmentId: "s1", settlementKey: "", remittedAmount: 5 }, actor))
         .rejects.toMatchObject({ code: "COD_IDEMPOTENCY_KEY_REQUIRED" });
      await expect(recordSettlement(db,
         { shipmentId: "s1", settlementKey: "key-2" }, actor))
         .rejects.toMatchObject({ code: "COD_AMOUNT_REQUIRED" });
   });
   it("reconciliation resolution is idempotent, reasoned, never overwrites", async () => {
      const s = ship({ events: [...ship().events,
         settle("k1", { collectedAmount: 900, remittedAmount: 900, reference: "R" })] });
      const { db, state } = fakeDb(s);
      const disc = aggregateCodAnalytics([s]).discrepancies
         .find((d) => d.type === "collected_mismatch")!;
      await expect(resolveDiscrepancy(db,
         { shipmentId: "s1", discrepancyKey: disc.key, reason: "" }, actor))
         .rejects.toMatchObject({ code: "COD_REASON_REQUIRED" });
      const a = await resolveDiscrepancy(db,
         { shipmentId: "s1", discrepancyKey: disc.key, reason: "Customer paid 900, confirmed" }, actor);
      const b = await resolveDiscrepancy(db,
         { shipmentId: "s1", discrepancyKey: disc.key, reason: "again" }, actor);
      expect(a.duplicate).toBe(false);
      expect(b.duplicate).toBe(true);
      expect(state.audits).toHaveLength(1);
      // Original amounts untouched.
      expect(settlementTotals(state.events).collected).toBe(900);
   });
   it("correction appends delta with before/after audit; duplicate prevented", async () => {
      const s = ship({ events: [...ship().events,
         settle("k1", { remittedAmount: 900, reference: "R" })] });
      const { db, state } = fakeDb(s);
      const input = { shipmentId: "s1", correctionKey: "corr-1",
         reason: "Bank statement shows extra 100", remittedDelta: 100 };
      const a = await correctSettlement(db, input, actor);
      const b = await correctSettlement(db, input, actor);
      expect(a.duplicate).toBe(false);
      expect(b.duplicate).toBe(true);
      expect(settlementTotals(state.events).remitted).toBe(1000);
      expect(state.audits[0].changes.before.remitted).toBe(900);
      expect(state.audits[0].changes.after.remitted).toBe(1000);
      expect(state.audits[0].changes.reason).toContain("Bank statement");
   });
   it("live booking switches stay OFF by default and are untouched", () => {
      const switches = resolveBookingSwitches({});
      expect(switches.globalEnabled).toBe(false);
      expect(Object.values(switches.providerEnabled).every((v) => v === false)).toBe(true);
   });
});

/* ---- route authz ---- */
const requireAdmin = vi.fn();
vi.mock("@src/lib/auth", () => ({
   requireAdmin: (...a: any[]) => requireAdmin(...a),
}));
vi.mock("@src/lib/prisma", () => ({
   prisma: { courierShipment: { findMany: vi.fn(async () => []) } },
}));
import { GET, POST } from "@src/app/api/courier/cod-analytics/route";

describe("route authorization", () => {
   beforeEach(() => vi.clearAllMocks());
   it("non-admin denied on GET and POST (financial corrections admin-only)", async () => {
      requireAdmin.mockResolvedValue(
         NextResponse.json({ error: "denied" }, { status: 403 }));
      const get = await GET(new NextRequest("http://localhost/api/courier/cod-analytics"));
      expect(get.status).toBe(403);
      const post = await POST(new NextRequest("http://localhost/api/courier/cod-analytics", {
         method: "POST", body: JSON.stringify({ action: "correct-settlement", shipmentId: "s1" }),
         headers: { "Content-Type": "application/json" } }));
      expect(post.status).toBe(403);
   });
   it("admin GET returns honest empty analytics; CSV same filters", async () => {
      requireAdmin.mockResolvedValue({ userId: "a", email: "a@x", isAdmin: true,
         session: { id: "a", name: "Admin" } });
      const res = await GET(new NextRequest("http://localhost/api/courier/cod-analytics?provider=pathao"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.currency).toBe("BDT");
      expect(body.overview.collectedEntered.total).toBeNull();
      const csv = await GET(new NextRequest("http://localhost/api/courier/cod-analytics?format=csv"));
      expect(csv.headers.get("content-type")).toContain("text/csv");
      expect(await csv.text()).toContain("expectedCodBDT");
   });
});
