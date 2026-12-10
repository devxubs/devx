/**
 * Phase 7 — COD & courier analytics (honest by construction).
 *
 * Evidence rules enforced throughout:
 *  - Delivered != collected != remitted. `codAmount` is the COD
 *    expected at booking; collection/remittance exist ONLY as
 *    staff-entered settlement events (labelled unverified — no
 *    provider settlement feed is integrated).
 *  - Missing != zero. Unknown amounts are `null` with a coverage
 *    count, never summed as 0.
 *  - Quoted != final. `deliveryCharge` is provider-reported at
 *    booking; Phase 6 quotes are not persisted, so quote variance
 *    is unavailable. A "final" charge exists only when staff enter
 *    one on a settlement (unverified).
 *  - ETA / on-time is unavailable (see eta.ts) — never derived.
 *  - Delivery duration uses bookedAt -> first applied-Delivered
 *    event only; delivered shipments without that event are
 *    counted as duration-unavailable, not estimated.
 *  - Order.status is never read or written here.
 *  - Live booking switches are never touched.
 *
 * Settlement storage (no schema change): append-only
 * CourierShipmentEvent rows (type COD_SETTLEMENT_RECORDED /
 * COD_SETTLEMENT_CORRECTION / COD_RECONCILIATION_RESOLVED) with a
 * sanitized `detail` payload, written in the same transaction as
 * an AuditLog row, serialized per shipment with SELECT ... FOR
 * UPDATE so idempotency-key duplicate checks cannot race.
 * Corrections are compensating events; originals never overwrite.
 */
import { createHash } from "node:crypto";
import { getProviderEta } from "./eta";
import type { CourierProviderId } from "./config";

export const COD_SETTLEMENT_EVENT = "COD_SETTLEMENT_RECORDED";
export const COD_CORRECTION_EVENT = "COD_SETTLEMENT_CORRECTION";
export const COD_RESOLUTION_EVENT = "COD_RECONCILIATION_RESOLVED";
export const COD_UNVERIFIED_LABEL =
   "Staff-entered, unverified — no provider settlement feed is integrated.";
const EPS = 0.01;
const MAX_AMOUNT = 10_000_000;

export interface CodEventInput {
   id?: string;
   type: string;
   providerStatus?: string | null;
   detail?: unknown;
   createdAt: Date | string;
}
export interface CodShipmentInput {
   id: string;
   provider: string;
   merchantRef: string;
   consignmentId?: string | null;
   bookingState: string;
   shipmentState?: string | null;
   codAmount: unknown;
   deliveryCharge?: unknown;
   bookedAt?: Date | string | null;
   createdAt: Date | string;
   order?: { orderId?: string | null } | null;
   events?: CodEventInput[];
}

export type SettlementStatus =
   | "pending" | "partial" | "settled" | "discrepancy" | "unverified";
export type ReturnClass =
   | "customer_return" | "rto" | "exchange" | "manual" | "cancelled" | "none";

const num = (v: unknown): number | null => {
   if (v === null || v === undefined) return null;
   const n = typeof v === "object" && typeof (v as any).toNumber === "function"
      ? (v as any).toNumber() : Number(v);
   return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const time = (v: Date | string | null | undefined): number | null => {
   if (!v) return null;
   const t = new Date(v).getTime();
   return Number.isFinite(t) ? t : null;
};
/** Idempotency/discrepancy keys: strict charset, never redacted
 *  (redaction would collapse distinct keys into one). */
export function cleanCodKey(value: unknown, max = 120): string {
   if (typeof value !== "string") return "";
   const k = value.trim().slice(0, max);
   return /^[A-Za-z0-9][A-Za-z0-9._:\-]*$/.test(k) ? k : "";
}
const detailOf = (e: CodEventInput): Record<string, unknown> =>
   e.detail && typeof e.detail === "object" && !Array.isArray(e.detail)
      ? (e.detail as Record<string, unknown>) : {};

/** Strip control chars / markup, cap length. Never store secrets:
 *  long token-like runs are redacted. */
export function sanitizeCodText(value: unknown, max = 200): string {
   if (typeof value !== "string") return "";
   return value
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/[<>]/g, "")
      .replace(/\b[A-Za-z0-9_\-]{32,}\b/g, "[redacted]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
}

export function parseCodAmount(
   value: unknown, field: string, required: boolean,
): number | null {
   if (value === null || value === undefined || value === "") {
      if (required) throw codError("COD_AMOUNT_REQUIRED", `${field} is required.`);
      return null;
   }
   const n = Number(value);
   if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT)
      throw codError("COD_AMOUNT_INVALID",
         `${field} must be a number between 0 and ${MAX_AMOUNT} BDT.`);
   return Math.round(n * 100) / 100;
}

export class CodError extends Error {
   code: string;
   constructor(code: string, message: string) {
      super(message); this.code = code;
   }
}
export const codError = (code: string, message: string) =>
   new CodError(code, message);

/* ---------------- settlement entries (from events) ---------------- */

export interface SettlementEntry {
   key: string;
   collectedAmount: number | null;
   remittedAmount: number | null;
   finalChargeAmount: number | null;
   reference: string;
   settledAt: string | null;
   note: string;
   enteredBy: string | null;
   recordedAt: string;
   unverified: true;
}
export interface SettlementTotals {
   entries: SettlementEntry[];
   corrections: number;
   /** null = no staff-entered evidence (NOT zero). */
   collected: number | null;
   remitted: number | null;
   finalCharge: number | null;
   references: string[];
}

export function settlementTotals(events: CodEventInput[] = []): SettlementTotals {
   const entries: SettlementEntry[] = [];
   let collected: number | null = null;
   let remitted: number | null = null;
   let finalCharge: number | null = null;
   let corrections = 0;
   const seenKeys = new Set<string>();
   const sorted = [...events].sort(
      (a, b) => (time(a.createdAt) ?? 0) - (time(b.createdAt) ?? 0));
   for (const e of sorted) {
      const d = detailOf(e);
      if (e.type === COD_SETTLEMENT_EVENT) {
         const key = cleanCodKey(d.settlementKey);
         // Defensive de-dupe: a repeated key counts once even if a
         // legacy/racing write produced two rows.
         if (!key || seenKeys.has(key)) continue;
         seenKeys.add(key);
         const entry: SettlementEntry = {
            key,
            collectedAmount: num(d.collectedAmount),
            remittedAmount: num(d.remittedAmount),
            finalChargeAmount: num(d.finalChargeAmount),
            reference: sanitizeCodText(d.reference, 120),
            settledAt: typeof d.settledAt === "string" ? d.settledAt : null,
            note: sanitizeCodText(d.note, 500),
            enteredBy: sanitizeCodText(d.enteredBy, 120) || null,
            recordedAt: new Date(e.createdAt).toISOString(),
            unverified: true,
         };
         entries.push(entry);
         if (entry.collectedAmount !== null)
            collected = (collected ?? 0) + entry.collectedAmount;
         if (entry.remittedAmount !== null)
            remitted = (remitted ?? 0) + entry.remittedAmount;
         if (entry.finalChargeAmount !== null)
            finalCharge = (finalCharge ?? 0) + entry.finalChargeAmount;
      } else if (e.type === COD_CORRECTION_EVENT) {
         const key = cleanCodKey(d.correctionKey);
         if (!key || seenKeys.has(`corr:${key}`)) continue;
         seenKeys.add(`corr:${key}`);
         corrections += 1;
         const dc = num(d.collectedDelta);
         const dr = num(d.remittedDelta);
         const df = num(d.finalChargeDelta);
         if (dc !== null) collected = (collected ?? 0) + dc;
         if (dr !== null) remitted = (remitted ?? 0) + dr;
         if (df !== null) finalCharge = (finalCharge ?? 0) + df;
      }
   }
   const round = (v: number | null) =>
      v === null ? null : Math.round(v * 100) / 100;
   return {
      entries, corrections,
      collected: round(collected), remitted: round(remitted),
      finalCharge: round(finalCharge),
      references: entries.map((e) => e.reference).filter(Boolean),
   };
}

export function settlementStatusFor(
   s: CodShipmentInput, totals: SettlementTotals,
): SettlementStatus {
   const expected = num(s.codAmount) ?? 0;
   const delivered = s.shipmentState === "Delivered";
   const hasEntry = totals.entries.length > 0;
   if (hasEntry && !delivered) return "discrepancy";
   if (!hasEntry) return "pending";
   if (totals.remitted !== null && totals.remitted > expected + EPS)
      return "discrepancy";
   if (totals.collected !== null &&
       Math.abs(totals.collected - expected) > EPS &&
       totals.remitted !== null && totals.remitted >= expected - EPS)
      return "discrepancy";
   // Evidence-based: amount matches but no reference on any entry
   // means the settlement cannot be verified against a statement.
   if (totals.references.length === 0) return "unverified";
   if (totals.remitted === null) return "unverified";
   if (totals.remitted >= expected - EPS) return "settled";
   if (totals.remitted > 0) return "partial";
   return "pending";
}

/* ---------------- classification / duration ---------------- */

export function classifyReturn(s: CodShipmentInput): ReturnClass {
   const types = new Set((s.events ?? []).map((e) => e.type));
   if (types.has("EXCHANGE_BOOKED") || types.has("EXCHANGE_LINKED"))
      return "exchange";
   if (types.has("RETURN_MANUAL_REQUESTED") || types.has("RETURN_MANUAL_RECEIVED"))
      return "manual";
   if (types.has("RETURN_REQUESTED")) return "customer_return";
   if (s.shipmentState === "Returned") return "rto";
   if (s.shipmentState === "Cancelled") return "cancelled";
   return "none";
}

/** Hours bookedAt -> first applied-Delivered event, else null. */
export function deliveryDurationHours(s: CodShipmentInput): number | null {
   const start = time(s.bookedAt);
   if (start === null) return null;
   let best: number | null = null;
   for (const e of s.events ?? []) {
      if (detailOf(e).appliedState !== "Delivered") continue;
      const t = time(e.createdAt);
      if (t === null || t < start) continue;
      if (best === null || t < best) best = t;
   }
   if (best === null) return null;
   return Math.round(((best - start) / 3_600_000) * 100) / 100;
}

/* ---------------- discrepancies / reconciliation ---------------- */

export interface Discrepancy {
   key: string;
   shipmentId: string;
   provider: string;
   merchantRef: string;
   orderId: string | null;
   type: string;
   expected: number | null;
   actual: number | null;
   difference: number | null;
   detail: string;
   resolved: boolean;
   resolution: { reason: string; resolvedBy: string | null; at: string } | null;
}

export function discrepancyKey(
   shipmentId: string, type: string,
   expected: number | null, actual: number | null,
): string {
   return createHash("sha256")
      .update([shipmentId, type, expected ?? "null", actual ?? "null"].join("|"))
      .digest("hex").slice(0, 32);
}

export function discrepanciesFor(
   s: CodShipmentInput, totals: SettlementTotals,
   duplicateReferences: Set<string> = new Set(),
): Discrepancy[] {
   const out: Discrepancy[] = [];
   const expected = num(s.codAmount);
   const delivered = s.shipmentState === "Delivered";
   const resolutions = new Map<string, Discrepancy["resolution"]>();
   for (const e of s.events ?? []) {
      if (e.type !== COD_RESOLUTION_EVENT) continue;
      const d = detailOf(e);
      const k = cleanCodKey(d.discrepancyKey, 64);
      if (k && !resolutions.has(k))
         resolutions.set(k, {
            reason: sanitizeCodText(d.reason, 500),
            resolvedBy: sanitizeCodText(d.resolvedBy, 120) || null,
            at: new Date(e.createdAt).toISOString(),
         });
   }
   const push = (type: string, exp: number | null, act: number | null,
      detail: string) => {
      const key = discrepancyKey(s.id, type, exp, act);
      out.push({
         key, shipmentId: s.id, provider: s.provider,
         merchantRef: s.merchantRef, orderId: s.order?.orderId ?? null,
         type, expected: exp, actual: act,
         difference: exp !== null && act !== null
            ? Math.round((act - exp) * 100) / 100 : null,
         detail, resolved: resolutions.has(key),
         resolution: resolutions.get(key) ?? null,
      });
   };
   if (totals.entries.length > 0 && !delivered)
      push("settlement_without_delivery", expected, totals.remitted,
         "Settlement entered but shipment is not Delivered.");
   if (delivered && totals.collected !== null && expected !== null &&
       Math.abs(totals.collected - expected) > EPS)
      push("collected_mismatch", expected, totals.collected,
         "Staff-entered collected amount differs from expected COD.");
   if (delivered && totals.remitted !== null && expected !== null &&
       totals.remitted < expected - EPS && totals.entries.length > 0 &&
       totals.references.length > 0)
      push("remitted_short", expected, totals.remitted,
         "Remitted (staff-entered) is less than expected COD.");
   if (totals.remitted !== null && expected !== null &&
       totals.remitted > expected + EPS)
      push("remitted_over", expected, totals.remitted,
         "Remitted (staff-entered) exceeds expected COD.");
   const reportedCharge = num(s.deliveryCharge);
   if (reportedCharge !== null && totals.finalCharge !== null &&
       Math.abs(totals.finalCharge - reportedCharge) > EPS)
      push("charge_variance", reportedCharge, totals.finalCharge,
         "Staff-entered final charge differs from provider-reported charge at booking.");
   for (const ref of totals.references)
      if (duplicateReferences.has(ref))
         push("duplicate_reference", null, totals.remitted,
            `Settlement reference "${ref}" is used on multiple shipments.`);
   return out;
}

/* ---------------- filters / timezone ---------------- */

export interface CodFilters {
   from?: string; to?: string; provider?: string;
   shipmentState?: string; settlementStatus?: string; search?: string;
}

/** Asia/Dhaka (UTC+6, no DST) calendar date -> UTC instant bounds. */
export function dhakaDateRange(from?: string, to?: string):
   { start: Date | null; endExclusive: Date | null } {
   const parse = (v: string | undefined, label: string) => {
      if (!v) return null;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
      if (!m) throw codError("COD_DATE_INVALID", `${label} must be YYYY-MM-DD.`);
      const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      const utc = Date.UTC(y, mo - 1, d);
      const check = new Date(utc);
      if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 ||
          check.getUTCDate() !== d)
         throw codError("COD_DATE_INVALID", `${label} is not a real date.`);
      return new Date(utc - 6 * 3_600_000);
   };
   const start = parse(from, "from");
   const toStart = parse(to, "to");
   const endExclusive = toStart
      ? new Date(toStart.getTime() + 24 * 3_600_000) : null;
   if (start && endExclusive && endExclusive <= start)
      throw codError("COD_DATE_INVALID", "to must not be before from.");
   return { start, endExclusive };
}

export function formatDhaka(v: Date | string | null | undefined): string {
   const t = time(v ?? null);
   if (t === null) return "";
   return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
   }).format(new Date(t));
}

/* ---------------- aggregation ---------------- */

const sumKnown = (vals: (number | null)[]) => {
   const known = vals.filter((v): v is number => v !== null);
   return {
      total: known.length
         ? Math.round(known.reduce((a, b) => a + b, 0) * 100) / 100 : null,
      knownCount: known.length, missingCount: vals.length - known.length,
   };
};
const median = (vals: number[]): number | null => {
   if (!vals.length) return null;
   const s = [...vals].sort((a, b) => a - b);
   const mid = Math.floor(s.length / 2);
   return s.length % 2 ? s[mid]
      : Math.round(((s[mid - 1] + s[mid]) / 2) * 100) / 100;
};

export function buildCodRow(s: CodShipmentInput, dupRefs: Set<string>) {
   const totals = settlementTotals(s.events);
   const status = settlementStatusFor(s, totals);
   const expected = num(s.codAmount);
   return {
      shipmentId: s.id, provider: s.provider, merchantRef: s.merchantRef,
      consignmentId: s.consignmentId ?? null,
      orderId: s.order?.orderId ?? null,
      bookingState: s.bookingState, shipmentState: s.shipmentState ?? null,
      createdAt: new Date(s.createdAt).toISOString(),
      createdAtDhaka: formatDhaka(s.createdAt),
      bookedAt: s.bookedAt ? new Date(s.bookedAt).toISOString() : null,
      expectedCod: expected,
      collectedEntered: totals.collected,
      remittedEntered: totals.remitted,
      outstandingKnown: expected !== null && totals.remitted !== null
         ? Math.round((expected - totals.remitted) * 100) / 100 : null,
      settlementStatus: status,
      settlementEntries: totals.entries.length,
      corrections: totals.corrections,
      references: totals.references,
      reportedCharge: num(s.deliveryCharge),
      finalChargeEntered: totals.finalCharge,
      returnClass: classifyReturn(s),
      deliveryDurationHours: deliveryDurationHours(s),
      discrepancies: discrepanciesFor(s, totals, dupRefs),
      unverifiedLabel: COD_UNVERIFIED_LABEL,
   };
}
export type CodRow = ReturnType<typeof buildCodRow>;

function summarize(rows: CodRow[]) {
   const booked = rows.filter((r) => r.bookingState === "BOOKED");
   const delivered = booked.filter((r) => r.shipmentState === "Delivered");
   const durations = delivered
      .map((r) => r.deliveryDurationHours)
      .filter((v): v is number => v !== null);
   const byStatus = (st: SettlementStatus) =>
      delivered.filter((r) => r.settlementStatus === st);
   const returns = { customer_return: 0, rto: 0, exchange: 0, manual: 0, cancelled: 0 };
   for (const r of booked)
      if (r.returnClass !== "none") returns[r.returnClass] += 1;
   return {
      shipments: rows.length,
      booked: booked.length,
      bookingFailed: rows.filter((r) => r.bookingState === "FAILED").length,
      bookingPending: rows.filter(
         (r) => r.bookingState === "REQUESTED" || r.bookingState === "BOOKING").length,
      delivered: delivered.length,
      returned: booked.filter((r) => r.shipmentState === "Returned").length,
      cancelled: booked.filter((r) => r.shipmentState === "Cancelled").length,
      inFlight: booked.filter((r) =>
         !["Delivered", "Returned", "Cancelled"].includes(r.shipmentState ?? "")).length,
      // Expected COD on delivered parcels — NOT collected money.
      deliveredExpectedCod: sumKnown(delivered.map((r) => r.expectedCod)),
      bookedExpectedCod: sumKnown(booked.map((r) => r.expectedCod)),
      collectedEntered: sumKnown(delivered.map((r) => r.collectedEntered)),
      remittedEntered: sumKnown(delivered.map((r) => r.remittedEntered)),
      pendingSettlement: {
         count: byStatus("pending").length,
         expectedCod: sumKnown(byStatus("pending").map((r) => r.expectedCod)),
      },
      partialSettlement: { count: byStatus("partial").length },
      settled: { count: byStatus("settled").length },
      discrepancy: { count: rows.filter(
         (r) => r.settlementStatus === "discrepancy").length },
      unverified: { count: byStatus("unverified").length },
      charges: {
         reportedAtBooking: sumKnown(booked.map((r) => r.reportedCharge)),
         finalEntered: sumKnown(booked.map((r) => r.finalChargeEntered)),
         quoted: null as null,
         quotedUnavailableReason:
            "Phase 6 charge quotes are not persisted; quoted-vs-final variance is unavailable.",
         varianceKnown: sumKnown(booked.map((r) =>
            r.reportedCharge !== null && r.finalChargeEntered !== null
               ? Math.round((r.finalChargeEntered - r.reportedCharge) * 100) / 100
               : null)),
      },
      performance: {
         deliveredCount: delivered.length,
         durationKnownCount: durations.length,
         durationUnavailableCount: delivered.length - durations.length,
         avgDurationHours: durations.length
            ? Math.round((durations.reduce((a, b) => a + b, 0) /
               durations.length) * 100) / 100 : null,
         medianDurationHours: median(durations),
         eta: getProviderEta("steadfast" as CourierProviderId),
         onTime: null as null,
         onTimeUnavailableReason:
            "No verified provider ETA exists, so on-time performance is unavailable.",
      },
      returns,
   };
}

export function aggregateCodAnalytics(
   shipments: CodShipmentInput[], filters: CodFilters = {},
) {
   const { start, endExclusive } = dhakaDateRange(filters.from, filters.to);
   const search = sanitizeCodText(filters.search, 120).toLowerCase();
   // Duplicate settlement references across the FULL input set.
   const refCounts = new Map<string, number>();
   for (const s of shipments)
      for (const ref of settlementTotals(s.events).references)
         refCounts.set(ref, (refCounts.get(ref) ?? 0) + 1);
   const dupRefs = new Set(
      [...refCounts].filter(([, n]) => n > 1).map(([r]) => r));

   let rows = shipments.map((s) => buildCodRow(s, dupRefs));
   rows = rows.filter((r) => {
      const t = time(r.createdAt);
      if (start && (t === null || t < start.getTime())) return false;
      if (endExclusive && (t === null || t >= endExclusive.getTime()))
         return false;
      if (filters.provider && r.provider !== filters.provider) return false;
      if (filters.shipmentState && r.shipmentState !== filters.shipmentState)
         return false;
      if (filters.settlementStatus &&
          r.settlementStatus !== filters.settlementStatus) return false;
      if (search && ![r.merchantRef, r.orderId ?? "", r.consignmentId ?? ""]
          .some((v) => v.toLowerCase().includes(search))) return false;
      return true;
   });

   const providers = [...new Set(rows.map((r) => r.provider))].sort();
   const byProvider = providers.map((provider) => {
      const pr = rows.filter((r) => r.provider === provider);
      const summary = summarize(pr);
      const terminal = summary.delivered + summary.returned + summary.cancelled;
      return {
         provider, ...summary,
         // Rates only with a real denominator; no ranking/score.
         deliveredRate: terminal > 0
            ? Math.round((summary.delivered / terminal) * 1000) / 10 : null,
         returnRate: terminal > 0
            ? Math.round((summary.returned / terminal) * 1000) / 10 : null,
      };
   });
   const discrepancies = rows.flatMap((r) => r.discrepancies);
   return {
      currency: "BDT", timezone: "Asia/Dhaka",
      filters, unverifiedLabel: COD_UNVERIFIED_LABEL,
      definitions: {
         deliveredExpectedCod:
            "Expected COD on Delivered shipments. Delivered does not mean collected or remitted.",
         collectedEntered: "Staff-entered collected amounts only; missing is null, not zero.",
         remittedEntered: "Staff-entered remitted amounts only; missing is null, not zero.",
         reportedCharge: "Provider-reported at booking; not a final settlement charge.",
      },
      overview: summarize(rows),
      byProvider, // real metrics only — intentionally unranked
      rows: rows.map(({ discrepancies: _d, ...r }) => r),
      discrepancies,
      openDiscrepancies: discrepancies.filter((d) => !d.resolved).length,
   };
}

/* ---------------- CSV (formula-injection safe) ---------------- */

export function csvCell(value: unknown): string {
   let s = value === null || value === undefined ? "" : String(value);
   // Neutralize spreadsheet formula injection.
   if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
   if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
   return s;
}

export function codRowsToCsv(
   rows: Record<string, unknown>[],
   opts: { scanTruncated?: boolean } = {},
): string {
   const cols = [
      "shipmentId", "provider", "merchantRef", "orderId", "consignmentId",
      "bookingState", "shipmentState", "createdAtDhaka", "expectedCodBDT",
      "collectedEnteredBDT", "remittedEnteredBDT", "outstandingKnownBDT",
      "settlementStatus", "references", "reportedChargeBDT",
      "finalChargeEnteredBDT", "returnClass", "deliveryDurationHours",
   ];
   const lines = opts.scanTruncated
      ? [
           csvCell(
              "WARNING: scan truncated - only the most recent shipments were scanned; totals may be incomplete. Narrow the date range.",
           ),
           cols.join(","),
        ]
      : [cols.join(",")];
   for (const r of rows)
      lines.push([
         r.shipmentId, r.provider, r.merchantRef, r.orderId, r.consignmentId,
         r.bookingState, r.shipmentState, r.createdAtDhaka, r.expectedCod,
         r.collectedEntered, r.remittedEntered, r.outstandingKnown,
         r.settlementStatus,
         Array.isArray(r.references) ? r.references.join("; ") : "",
         r.reportedCharge, r.finalChargeEntered, r.returnClass,
         r.deliveryDurationHours,
      ].map(csvCell).join(","));
   return lines.join("\r\n") + "\r\n";
}

/* ---------------- write services (admin route enforces authz) ---------------- */

export interface CodActor { id: string | null; label: string | null }

async function lockShipment(tx: any, shipmentId: string) {
   const rows = await tx.$queryRaw`
      SELECT id FROM CourierShipment WHERE id = ${shipmentId} FOR UPDATE`;
   if (!rows?.length)
      throw codError("COD_SHIPMENT_NOT_FOUND", "Shipment not found.");
   return tx.courierShipment.findUnique({
      where: { id: shipmentId },
      include: { events: { orderBy: { createdAt: "asc" } }, order: true },
   });
}

async function auditCod(tx: any, actor: CodActor, shipment: any,
   operation: string, summary: string, changes: Record<string, unknown>) {
   await tx.auditLog.create({
      data: {
         actorId: actor.id, actorLabel: actor.label, action: "PAYMENT",
         entityType: "COURIER_SHIPMENT", entityId: shipment.id,
         entityCustomId: shipment.merchantRef, summary,
         changes: { operation, ...changes },
      },
   });
}

const requireKey = (v: unknown, field: string) => {
   const k = cleanCodKey(v);
   if (!k || k.length < 4)
      throw codError("COD_IDEMPOTENCY_KEY_REQUIRED",
         `${field} (min 4 chars) is required for duplicate prevention.`);
   return k;
};

export async function recordSettlement(db: any, input: {
   shipmentId: string; settlementKey: unknown;
   collectedAmount?: unknown; remittedAmount?: unknown;
   finalChargeAmount?: unknown; reference?: unknown;
   settledAt?: unknown; note?: unknown;
}, actor: CodActor) {
   const key = requireKey(input.settlementKey, "settlementKey");
   const collected = parseCodAmount(input.collectedAmount, "collectedAmount", false);
   const remitted = parseCodAmount(input.remittedAmount, "remittedAmount", false);
   const finalCharge = parseCodAmount(input.finalChargeAmount, "finalChargeAmount", false);
   if (collected === null && remitted === null && finalCharge === null)
      throw codError("COD_AMOUNT_REQUIRED",
         "Enter at least one of collectedAmount, remittedAmount, finalChargeAmount.");
   const reference = sanitizeCodText(input.reference, 120);
   const note = sanitizeCodText(input.note, 500);
   let settledAt: string | null = null;
   if (input.settledAt) {
      const t = time(String(input.settledAt));
      if (t === null) throw codError("COD_DATE_INVALID", "settledAt is not a valid date.");
      settledAt = new Date(t).toISOString();
   }
   return db.$transaction(async (tx: any) => {
      const shipment = await lockShipment(tx, input.shipmentId);
      const existing = settlementTotals(shipment.events)
         .entries.find((e) => e.key === key);
      if (existing) return { duplicate: true, entry: existing, shipmentId: shipment.id };
      const detail = {
         settlementKey: key, collectedAmount: collected,
         remittedAmount: remitted, finalChargeAmount: finalCharge,
         reference, settledAt, note,
         enteredBy: actor.label ?? actor.id, unverified: true,
         source: "staff_entered",
      };
      await tx.courierShipmentEvent.create({
         data: { shipmentId: shipment.id, type: COD_SETTLEMENT_EVENT, detail },
      });
      await auditCod(tx, actor, shipment, "cod_settlement_recorded",
         `COD settlement entered (unverified) for ${shipment.merchantRef}`,
         { settlementKey: key, collectedAmount: collected,
           remittedAmount: remitted, finalChargeAmount: finalCharge,
           reference: reference || null, unverified: true });
      return { duplicate: false, entry: { ...detail, key }, shipmentId: shipment.id };
   });
}

export async function resolveDiscrepancy(db: any, input: {
   shipmentId: string; discrepancyKey: unknown; reason: unknown;
}, actor: CodActor) {
   const reason = sanitizeCodText(input.reason, 500);
   if (reason.length < 4)
      throw codError("COD_REASON_REQUIRED",
         "A resolution reason is required; amounts are never overwritten.");
   const wanted = cleanCodKey(input.discrepancyKey, 64);
   return db.$transaction(async (tx: any) => {
      const shipment = await lockShipment(tx, input.shipmentId);
      const totals = settlementTotals(shipment.events);
      const current = discrepanciesFor(shipment, totals)
         .find((d) => d.key === wanted);
      if (!current)
         throw codError("COD_DISCREPANCY_NOT_FOUND",
            "Discrepancy not found or amounts changed since it was listed.");
      if (current.resolved)
         return { duplicate: true, discrepancy: current };
      await tx.courierShipmentEvent.create({
         data: {
            shipmentId: shipment.id, type: COD_RESOLUTION_EVENT,
            detail: {
               discrepancyKey: wanted, type: current.type,
               expected: current.expected, actual: current.actual,
               reason, resolvedBy: actor.label ?? actor.id,
            },
         },
      });
      await auditCod(tx, actor, shipment, "cod_discrepancy_resolved",
         `COD discrepancy resolved for ${shipment.merchantRef}: ${current.type}`,
         { discrepancyKey: wanted, type: current.type,
           expected: current.expected, actual: current.actual, reason });
      return { duplicate: false, discrepancy: { ...current, resolved: true } };
   });
}

/** Admin financial correction: compensating delta event only. */
export async function correctSettlement(db: any, input: {
   shipmentId: string; correctionKey: unknown; reason: unknown;
   collectedDelta?: unknown; remittedDelta?: unknown;
   finalChargeDelta?: unknown;
}, actor: CodActor) {
   const key = requireKey(input.correctionKey, "correctionKey");
   const reason = sanitizeCodText(input.reason, 500);
   if (reason.length < 4)
      throw codError("COD_REASON_REQUIRED", "A correction reason is required.");
   const delta = (v: unknown, f: string) => {
      if (v === null || v === undefined || v === "") return null;
      const n = Number(v);
      if (!Number.isFinite(n) || Math.abs(n) > MAX_AMOUNT)
         throw codError("COD_AMOUNT_INVALID", `${f} is invalid.`);
      return Math.round(n * 100) / 100;
   };
   const collectedDelta = delta(input.collectedDelta, "collectedDelta");
   const remittedDelta = delta(input.remittedDelta, "remittedDelta");
   const finalChargeDelta = delta(input.finalChargeDelta, "finalChargeDelta");
   if (collectedDelta === null && remittedDelta === null &&
       finalChargeDelta === null)
      throw codError("COD_AMOUNT_REQUIRED", "Enter at least one correction delta.");
   return db.$transaction(async (tx: any) => {
      const shipment = await lockShipment(tx, input.shipmentId);
      const before = settlementTotals(shipment.events);
      if ((shipment.events ?? []).some((e: any) =>
          e.type === COD_CORRECTION_EVENT &&
          detailOf(e).correctionKey === key))
         return { duplicate: true, before, shipmentId: shipment.id };
      await tx.courierShipmentEvent.create({
         data: {
            shipmentId: shipment.id, type: COD_CORRECTION_EVENT,
            detail: {
               correctionKey: key, collectedDelta, remittedDelta,
               finalChargeDelta, reason,
               correctedBy: actor.label ?? actor.id, unverified: true,
            },
         },
      });
      const after = {
         collected: before.collected === null && collectedDelta === null ? null
            : Math.round(((before.collected ?? 0) + (collectedDelta ?? 0)) * 100) / 100,
         remitted: before.remitted === null && remittedDelta === null ? null
            : Math.round(((before.remitted ?? 0) + (remittedDelta ?? 0)) * 100) / 100,
         finalCharge: before.finalCharge === null && finalChargeDelta === null ? null
            : Math.round(((before.finalCharge ?? 0) + (finalChargeDelta ?? 0)) * 100) / 100,
      };
      await auditCod(tx, actor, shipment, "cod_settlement_corrected",
         `COD settlement correction for ${shipment.merchantRef}: ${reason}`,
         { correctionKey: key, reason,
           before: { collected: before.collected, remitted: before.remitted,
                     finalCharge: before.finalCharge },
           after });
      return { duplicate: false, before, after, shipmentId: shipment.id };
   });
}
