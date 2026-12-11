/**
 * Dynamic courier provider management (server-side).
 * Manual providers are unlimited; API providers must name a
 * supported adapter. Credentials never live here — they stay in
 * the encrypted CourierCredential store keyed by credentialKey.
 */
import { prisma } from "@src/lib/prisma";
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "./config";
import { isBlockedCourierName } from "@src/lib/courierSubmission";

export const SUPPORTED_ADAPTERS = COURIER_PROVIDER_IDS;

export interface DeliveryConfig {
   insideDhakaCharge?: number | null;
   outsideDhakaCharge?: number | null;
   remoteAreaCharge?: number | null;
   defaultCharge?: number | null;
   codSupported?: boolean;
   codCharge?: number | null;
   codPercentage?: number | null;
   returnCharge?: number | null;
   exchangeSupported?: boolean;
   estimatedDeliveryTime?: string | null;
   // Phase 3 provider Booking Defaults (stored in deliveryConfig JSON).
   invoicePrefix?: string | null;
   defaultWeightKg?: number | null;
   sendItemDescription?: boolean;
   defaultNote?: string | null;
}

const NUMERIC_DELIVERY_KEYS = [
   "insideDhakaCharge","outsideDhakaCharge","remoteAreaCharge","defaultCharge",
   "codCharge","codPercentage","returnCharge",
] as const;

export function validateDeliveryConfig(input: unknown): { ok: true; value: DeliveryConfig | null } | { ok: false; error: string } {
   if (input === undefined || input === null) return { ok: true, value: null };
   if (typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "deliveryConfig must be an object." };
   const out: DeliveryConfig = {};
   const src = input as Record<string, unknown>;
   for (const key of NUMERIC_DELIVERY_KEYS) {
      const v = src[key];
      if (v === undefined || v === null || v === "") { out[key] = null; continue; }
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 100000) return { ok: false, error: `${key} must be a non-negative amount (BDT).` };
      out[key] = Math.round(n * 100) / 100;
   }
   if (out.codPercentage != null && out.codPercentage > 100) return { ok: false, error: "codPercentage cannot exceed 100." };
   out.codSupported = src.codSupported === true;
   out.exchangeSupported = src.exchangeSupported === true;
   const eta = src.estimatedDeliveryTime;
   out.estimatedDeliveryTime = typeof eta === "string" && eta.trim() ? eta.trim().slice(0, 80) : null;
   // Phase 3 Booking Defaults validation.
   const prefix = src.invoicePrefix;
   if (prefix !== undefined && prefix !== null && prefix !== "") {
      if (typeof prefix !== "string" || prefix.length > 30 || !/^[A-Za-z0-9_\-{}]+$/.test(prefix)) {
         return { ok: false, error: "invoicePrefix may contain only letters, digits, -, _ and {order_date}/{id_mask} tokens (max 30 chars)." };
      }
      const tokens = prefix.match(/\{[^}]*\}/g) ?? [];
      if (tokens.some((t) => t !== "{order_date}" && t !== "{id_mask}")) {
         return { ok: false, error: "invoicePrefix supports only {order_date} and {id_mask} tokens." };
      }
      out.invoicePrefix = prefix;
   } else out.invoicePrefix = null;
   const weight = src.defaultWeightKg;
   if (weight !== undefined && weight !== null && weight !== "") {
      const n = Number(weight);
      if (!Number.isFinite(n) || n < 0.5 || n > 10) return { ok: false, error: "defaultWeightKg must be between 0.5 and 10 kg." };
      out.defaultWeightKg = Math.round(n * 100) / 100;
   } else out.defaultWeightKg = null;
   out.sendItemDescription = src.sendItemDescription === true;
   const note = src.defaultNote;
   if (note !== undefined && note !== null && note !== "") {
      if (typeof note !== "string" || note.length > 480) return { ok: false, error: "defaultNote must be at most 480 characters." };
      out.defaultNote = note.trim() || null;
   } else out.defaultNote = null;
   return { ok: true, value: out };
}

export interface ProviderInput {
   name?: unknown; displayName?: unknown; description?: unknown; logoUrl?: unknown;
   websiteUrl?: unknown; supportPhone?: unknown; supportEmail?: unknown; supportAddress?: unknown;
   integrationType?: unknown; adapterId?: unknown; isActive?: unknown;
   trackingEnabled?: unknown; trackingUrlTemplate?: unknown; deliveryConfig?: unknown; sortOrder?: unknown;
}

function optText(v: unknown, max: number): string | null {
   return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

export function validateProviderInput(input: ProviderInput, partial = false):
   | { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
   const data: Record<string, unknown> = {};
   if (!partial || input.name !== undefined) {
      const name = optText(input.name, 80);
      if (!name) return { ok: false, error: "Courier name is required." };
      // API-blocked providers are hidden from active selection
      // (owner cleanup 2026-12-10): cannot be created or renamed
      // into. Existing historical rows are untouched.
      if (isBlockedCourierName(name)) {
         return { ok: false, error: "This courier is not available for selection." };
      }
      data.name = name;
   }
   if (!partial || input.integrationType !== undefined) {
      const type = input.integrationType === "API" ? "API" : input.integrationType === "MANUAL" ? "MANUAL" : null;
      if (!type) return { ok: false, error: "Integration type must be API or MANUAL." };
      data.integrationType = type;
      if (type === "API") {
         const adapter = input.adapterId;
         if (typeof adapter !== "string" || !SUPPORTED_ADAPTERS.includes(adapter as CourierProviderId)) {
            return { ok: false, error: `API providers require a supported adapter (${SUPPORTED_ADAPTERS.join(", ")}).` };
         }
         data.adapterId = adapter;
         data.credentialKey = adapter;
      } else {
         data.adapterId = null;
         data.credentialKey = null;
      }
   }
   for (const [key, max] of [["displayName",80],["description",1000],["logoUrl",500],["websiteUrl",500],["supportPhone",40],["supportEmail",120],["supportAddress",500],["trackingUrlTemplate",500]] as const) {
      if (input[key] !== undefined) data[key] = optText(input[key], max);
   }
   if (typeof data.supportEmail === "string" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.supportEmail)) {
      return { ok: false, error: "Support email is not valid." };
   }
   if (typeof data.trackingUrlTemplate === "string") {
      // Tracking links are rendered as clickable hrefs for staff:
      // https only, no embedded credentials. Placeholders are
      // substituted with a dummy code for validation.
      let valid = false;
      try {
         const parsed = new URL(
            data.trackingUrlTemplate.replaceAll(/\{(?:trackingId|trackingCode|consignmentId)\}/g, "X"),
         );
         valid = parsed.protocol === "https:" && !!parsed.hostname &&
            !parsed.username && !parsed.password;
      } catch { valid = false; }
      if (!valid) return { ok: false, error: "Tracking URL template must be a valid https:// URL without embedded credentials." };
   }
   if (input.isActive !== undefined) data.isActive = input.isActive === true;
   else if (!partial) data.isActive = false; // newly added couriers start Inactive
   if (input.trackingEnabled !== undefined) data.trackingEnabled = input.trackingEnabled === true;
   if (input.sortOrder !== undefined) {
      const n = Number(input.sortOrder);
      if (!Number.isInteger(n)) return { ok: false, error: "Sort order must be an integer." };
      data.sortOrder = n;
   }
   if (input.deliveryConfig !== undefined) {
      const dc = validateDeliveryConfig(input.deliveryConfig);
      if (!dc.ok) return dc;
      data.deliveryConfig = dc.value;
   }
   return { ok: true, data };
}

export function serializeProvider(p: any) {
   return {
      id: p.id, name: p.name, displayName: p.displayName, description: p.description,
      logoUrl: p.logoUrl, websiteUrl: p.websiteUrl, supportPhone: p.supportPhone,
      supportEmail: p.supportEmail, supportAddress: p.supportAddress,
      integrationType: p.integrationType, adapterId: p.adapterId,
      isActive: p.isActive, trackingEnabled: p.trackingEnabled,
      trackingUrlTemplate: p.trackingUrlTemplate, deliveryConfig: p.deliveryConfig ?? null,
      sortOrder: p.sortOrder, lastTestAt: p.lastTestAt, lastTestOk: p.lastTestOk,
      lastTestMessage: p.lastTestMessage, createdAt: p.createdAt, updatedAt: p.updatedAt,
   };
}

/**
 * Connection-verification state (Batch C). `lastTestOk === true`
 * is established ONLY by a successful Test Connection; saving
 * credentials never sets it. Any successful credential /
 * connection-configuration change clears all three fields in the
 * same transaction as the credential write, so a stale "verified"
 * can never describe credentials that were never tested.
 */
export async function invalidateConnectionVerification(
   db: any,
   adapterId: string,
): Promise<void> {
   if (typeof db?.courierProvider?.updateMany !== "function") return;
   await db.courierProvider.updateMany({
      where: { adapterId },
      data: { lastTestAt: null, lastTestOk: null, lastTestMessage: null, lastTestFingerprint: null },
   });
}

/** Persist a Test Connection outcome. Success verifies; failure
 * leaves the provider unverified (lastTestOk = false). */
export async function recordConnectionTestResult(
   db: any,
   adapterId: string,
   verified: boolean,
   message: string | null,
   fingerprint: string | null = null,
): Promise<void> {
   await db.courierProvider.updateMany({
      where: { adapterId },
      data: {
         lastTestAt: new Date(),
         lastTestOk: verified,
         // Batch 2: the fingerprint of the exact configuration
         // tested is stored ONLY on success; a failed test
         // clears it. Never exposed outside the server.
         lastTestFingerprint: verified ? fingerprint : null,
         lastTestMessage:
            typeof message === "string" ? message.slice(0, 300) : null,
      },
   });
}

/**
 * Duplicate provider guard (no schema change): the DB unique
 * constraint covers the exact name only, so case/space variants
 * and a second API row for the same adapter (which would share
 * one credential set + verification state ambiguously) are
 * rejected server-side. Returns a message or null. Historical
 * duplicate rows are never rewritten — only new writes check.
 */
export async function findDuplicateProvider(
   db: any,
   data: { name?: unknown; adapterId?: unknown; integrationType?: unknown },
   excludeId?: string,
): Promise<string | null> {
   const rows = await db.courierProvider.findMany({
      select: { id: true, name: true, adapterId: true, integrationType: true },
   });
   const name = typeof data.name === "string" ? data.name.trim().toLowerCase() : null;
   for (const row of rows) {
      if (excludeId && row.id === excludeId) continue;
      if (name && String(row.name ?? "").trim().toLowerCase() === name)
         return `A courier named "${row.name}" already exists.`;
      if (
         data.integrationType === "API" &&
         typeof data.adapterId === "string" &&
         row.integrationType === "API" &&
         row.adapterId === data.adapterId
      )
         return `An API courier for the "${data.adapterId}" adapter already exists ("${row.name}"). Each adapter can be added once — edit that courier instead.`;
   }
   return null;
}

export async function listProviders(db: any = prisma) {
   // No default providers: couriers exist only after explicit user creation.
   const rows = await db.courierProvider.findMany({
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
   });
   return rows.map(serializeProvider);
}

/** Active manual provider names for assignment pickers. */
export async function activeManualProviderNames(db: any = prisma): Promise<string[] | null> {
   try {
      const rows = await db.courierProvider.findMany({
         where: { isActive: true, integrationType: "MANUAL" },
         orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
         select: { name: true },
      });
      return rows.map((r: any) => r.name).filter((name: string) => !isBlockedCourierName(name));
   } catch { return null; }
}

export async function providerReferenceCount(db: any, provider: { name: string; adapterId: string | null }): Promise<number> {
   const [orders, shipments] = await Promise.all([
      db.order.count({ where: { courier: provider.name } }),
      provider.adapterId
         ? db.courierShipment.count({ where: { provider: provider.adapterId } })
         : Promise.resolve(0),
   ]);
   return orders + shipments;
}

/**
 * Adapter ids with an ACTIVE API CourierProvider row. Booking
 * and the options endpoint require this row: credentials in env
 * alone (provider never added in Settings, or deactivated) are
 * NOT bookable. Fail-closed: any lookup error yields no active
 * providers rather than assuming availability.
 */
export async function activeApiAdapterIds(
   db: any = prisma,
): Promise<Set<CourierProviderId>> {
   try {
      const rows = await db.courierProvider.findMany({
         where: { integrationType: "API", isActive: true, adapterId: { not: null } },
         select: { adapterId: true },
      });
      return new Set(
         rows
            .map((r: any) => r.adapterId)
            .filter((id: unknown): id is CourierProviderId =>
               SUPPORTED_ADAPTERS.includes(id as CourierProviderId)),
      );
   } catch {
      return new Set();
   }
}

export async function hasActiveApiProvider(
   db: any,
   provider: CourierProviderId,
): Promise<boolean> {
   try {
      const row = await db.courierProvider.findFirst({
         where: { adapterId: provider, integrationType: "API", isActive: true },
         select: { id: true },
      });
      return !!row;
   } catch {
      return false;
   }
}

/**
 * Apply a provider invoice prefix to a merchant reference.
 * Prefix is PREPENDED to the existing unique ref (attempt suffix
 * included), so uniqueness/idempotency are preserved exactly.
 * Tokens: {order_date} = YYYYMMDD, {id_mask} = order ref digits.
 * Result capped at 100 chars (Steadfast invoice limit); if the
 * prefix would overflow, the unprefixed ref is kept.
 */
export function applyInvoicePrefix(
   prefix: string | null | undefined,
   merchantRef: string,
   orderRef: string,
   now: Date = new Date(),
): string {
   if (!prefix) return merchantRef;
   const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
   const resolved = prefix
      .replaceAll("{order_date}", ymd)
      .replaceAll("{id_mask}", String(orderRef).replace(/\D/g, "") || String(orderRef));
   const combined = `${resolved}${merchantRef}`;
   return combined.length <= 100 ? combined : merchantRef;
}
