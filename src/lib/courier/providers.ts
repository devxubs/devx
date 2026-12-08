/**
 * Dynamic courier provider management (server-side).
 * Manual providers are unlimited; API providers must name a
 * supported adapter. Credentials never live here — they stay in
 * the encrypted CourierCredential store keyed by credentialKey.
 */
import { prisma } from "@src/lib/prisma";
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "./config";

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

const SEED_PROVIDERS = [
   { name: "Steadfast", displayName: "Steadfast Courier", integrationType: "API", adapterId: "steadfast", credentialKey: "steadfast", sortOrder: 0 },
   { name: "Pathao", displayName: "Pathao Courier", integrationType: "API", adapterId: "pathao", credentialKey: "pathao", sortOrder: 1 },
];

/** Idempotent, create-only seeding. Never overwrites provider
 * settings or credentials. Safe when the table does not exist yet. */
export async function ensureSeedProviders(db: any = prisma): Promise<void> {
   try {
      for (const seed of SEED_PROVIDERS) {
         await db.courierProvider.upsert({
            where: { name: seed.name },
            update: {},
            create: seed,
         });
      }
   } catch { /* table not pushed yet — degrade silently */ }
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
      return rows.map((r: any) => r.name);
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
