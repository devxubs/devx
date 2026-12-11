/**
 * Courier pickup locations (Batch 3) — server-side only.
 *
 * A pickup location is operational configuration: contact/address
 * reference data plus the provider store identifiers that are
 * actually transmitted (Pathao store_id, REDX pickup_store_id /
 * pickup_area_id). Steadfast/eCourier/Taratari contracts have no
 * pickup field — for them the record is reference/snapshot only
 * and the UI must never claim the address is sent.
 *
 * Resolution semantics (approved):
 *  - Explicit location selected: required provider IDs must be
 *    present or booking/quote HARD-FAILS. Never guess, never
 *    silently fall back to credential defaults.
 *  - No location selected: legacy behavior, byte-identical
 *    (Pathao credential Store ID, REDX store omitted). The one
 *    exception is charge quotes, which use the default
 *    location's REDX pickup area when one exists (quotes were
 *    previously impossible for REDX without it).
 *  - The shipment snapshots location id + name + exact provider
 *    store ID sent; retry reuses the snapshot.
 */
import { prisma } from "@src/lib/prisma";
import { logAudit, type AuditActor } from "@src/lib/audit";
import type { CourierProviderId } from "./config";
import { CourierError } from "./errors";
import { normalizeBdPhone } from "./shipmentState";

export interface PickupLocationInput {
   name?: unknown;
   contactPerson?: unknown;
   phone?: unknown;
   address?: unknown;
   district?: unknown;
   city?: unknown;
   area?: unknown;
   postcode?: unknown;
   warehouseId?: unknown;
   pathaoStoreId?: unknown;
   redxPickupStoreId?: unknown;
   redxPickupAreaId?: unknown;
   isDefault?: unknown;
}

export interface PickupLocationData {
   name: string;
   contactPerson: string | null;
   phone: string | null;
   address: string | null;
   district: string | null;
   city: string | null;
   area: string | null;
   postcode: string | null;
   warehouseId: string | null;
   pathaoStoreId: number | null;
   redxPickupStoreId: number | null;
   redxPickupAreaId: number | null;
   isDefault: boolean;
}

const TEXT_FIELDS = [
   ["contactPerson", 100],
   ["address", 500],
   ["district", 100],
   ["city", 100],
   ["area", 100],
   ["postcode", 20],
] as const;

function pickupError(code: string, message: string): CourierError {
   return new CourierError(code, message, "unknown", false);
}

function optionalText(value: unknown, label: string, max: number): string | null {
   if (value === null || value === undefined || value === "") return null;
   if (typeof value !== "string")
      throw pickupError("COURIER_PICKUP_INVALID", `${label} must be text.`);
   const trimmed = value.trim();
   if (!trimmed) return null;
   if (trimmed.length > max)
      throw pickupError(
         "COURIER_PICKUP_INVALID",
         `${label} exceeds ${max} characters.`,
      );
   return trimmed;
}

function optionalPositiveId(value: unknown, label: string): number | null {
   if (value === null || value === undefined || value === "") return null;
   const n = typeof value === "string" ? Number(value) : value;
   if (typeof n !== "number" || !Number.isInteger(n) || n <= 0)
      throw pickupError(
         "COURIER_PICKUP_INVALID",
         `${label} must be a positive integer ID from the provider panel.`,
      );
   return n;
}

/** Validate + normalize a full pickup-location payload. */
export function validatePickupLocationInput(
   input: PickupLocationInput,
): PickupLocationData {
   if (!input || typeof input !== "object" || Array.isArray(input))
      throw pickupError("COURIER_PICKUP_INVALID", "Pickup location must be an object.");
   const name = optionalText(input.name, "Name", 100);
   if (!name)
      throw pickupError("COURIER_PICKUP_INVALID", "Pickup location name is required.");
   const rawPhone = optionalText(input.phone, "Phone", 20);
   let phone: string | null = null;
   if (rawPhone) {
      phone = normalizeBdPhone(rawPhone);
      if (!phone)
         throw pickupError(
            "COURIER_PICKUP_INVALID",
            "Phone must be a valid Bangladesh number (11 digits).",
         );
   }
   const data: PickupLocationData = {
      name,
      contactPerson: null,
      phone,
      address: null,
      district: null,
      city: null,
      area: null,
      postcode: null,
      warehouseId: optionalText(input.warehouseId, "Warehouse", 191),
      pathaoStoreId: optionalPositiveId(input.pathaoStoreId, "Pathao Store ID"),
      redxPickupStoreId: optionalPositiveId(input.redxPickupStoreId, "REDX pickup store ID"),
      redxPickupAreaId: optionalPositiveId(input.redxPickupAreaId, "REDX pickup area ID"),
      isDefault: input.isDefault === true,
   };
   for (const [field, max] of TEXT_FIELDS) {
      data[field] = optionalText(input[field], field, max);
   }
   return data;
}

export function serializePickupLocation(row: any) {
   if (!row) return row;
   return {
      id: row.id,
      name: row.name,
      contactPerson: row.contactPerson ?? null,
      phone: row.phone ?? null,
      address: row.address ?? null,
      district: row.district ?? null,
      city: row.city ?? null,
      area: row.area ?? null,
      postcode: row.postcode ?? null,
      warehouseId: row.warehouseId ?? null,
      pathaoStoreId: row.pathaoStoreId ?? null,
      redxPickupStoreId: row.redxPickupStoreId ?? null,
      redxPickupAreaId: row.redxPickupAreaId ?? null,
      isDefault: row.isDefault === true,
      createdAt: row.createdAt ?? null,
      updatedAt: row.updatedAt ?? null,
   };
}

async function auditPickup(
   tx: any,
   actor: AuditActor,
   row: any,
   operation: string,
   changedFields: string[],
): Promise<void> {
   await logAudit(tx, {
      actor,
      action:
         operation === "pickup_created"
            ? "CREATE"
            : operation === "pickup_deleted"
              ? "DELETE"
              : "UPDATE",
      entityType: "COURIER_PICKUP_LOCATION",
      entityId: row.id,
      entityCustomId: row.name,
      summary: `Courier pickup location "${row.name}" ${operation.replace("pickup_", "")}`,
      // Field NAMES only — never contact/address contents.
      changes: { operation, changedFields },
   });
}

async function assertWarehouseExists(tx: any, warehouseId: string | null) {
   if (!warehouseId) return;
   const warehouse = await tx.warehouse.findFirst({
      where: { id: warehouseId, isDeleted: false },
      select: { id: true },
   });
   if (!warehouse)
      throw pickupError(
         "COURIER_PICKUP_WAREHOUSE_NOT_FOUND",
         "The selected warehouse does not exist.",
      );
}

async function assertNameAvailable(tx: any, name: string, excludeId?: string) {
   const clash = await tx.courierPickupLocation.findFirst({
      where: {
         isDeleted: false,
         name,
         ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
   });
   if (clash)
      throw pickupError(
         "COURIER_PICKUP_NAME_TAKEN",
         "An active pickup location with this name already exists.",
      );
}

/** Clear every other default inside the caller's transaction. */
async function clearOtherDefaults(tx: any, keepId: string) {
   await tx.courierPickupLocation.updateMany({
      where: { isDefault: true, isDeleted: false, id: { not: keepId } },
      data: { isDefault: false },
   });
}

export async function listPickupLocations(db: any = prisma) {
   const rows = await db.courierPickupLocation.findMany({
      where: { isDeleted: false },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
   });
   return rows.map(serializePickupLocation);
}

export async function createPickupLocation(
   input: PickupLocationInput,
   actor: AuditActor,
   db: any = prisma,
) {
   const data = validatePickupLocationInput(input);
   return db.$transaction(async (tx: any) => {
      await assertWarehouseExists(tx, data.warehouseId);
      await assertNameAvailable(tx, data.name);
      const row = await tx.courierPickupLocation.create({ data });
      if (data.isDefault) await clearOtherDefaults(tx, row.id);
      await auditPickup(tx, actor, row, "pickup_created", Object.keys(data));
      return serializePickupLocation(row);
   });
}

export async function updatePickupLocation(
   id: string,
   input: PickupLocationInput,
   actor: AuditActor,
   db: any = prisma,
) {
   const data = validatePickupLocationInput(input);
   return db.$transaction(async (tx: any) => {
      const existing = await tx.courierPickupLocation.findFirst({
         where: { id, isDeleted: false },
      });
      if (!existing)
         throw pickupError("COURIER_PICKUP_NOT_FOUND", "Pickup location not found.");
      await assertWarehouseExists(tx, data.warehouseId);
      await assertNameAvailable(tx, data.name, id);
      const changedFields = (Object.keys(data) as (keyof PickupLocationData)[])
         .filter((f) => (existing[f] ?? null) !== (data[f] ?? null));
      const row = await tx.courierPickupLocation.update({
         where: { id },
         data,
      });
      if (data.isDefault) await clearOtherDefaults(tx, row.id);
      await auditPickup(tx, actor, row, "pickup_updated", changedFields);
      return serializePickupLocation(row);
   });
}

/** Soft-delete; shipments keep their snapshot (FK SetNull). */
export async function deletePickupLocation(
   id: string,
   actor: AuditActor,
   db: any = prisma,
) {
   return db.$transaction(async (tx: any) => {
      const existing = await tx.courierPickupLocation.findFirst({
         where: { id, isDeleted: false },
      });
      if (!existing)
         throw pickupError("COURIER_PICKUP_NOT_FOUND", "Pickup location not found.");
      const row = await tx.courierPickupLocation.update({
         where: { id },
         data: { isDeleted: true, deletedAt: new Date(), isDefault: false },
      });
      await auditPickup(tx, actor, row, "pickup_deleted", ["isDeleted"]);
      return serializePickupLocation(row);
   });
}

export interface ResolvedPickup {
   pickupLocationId: string;
   pickupNameSnapshot: string;
   /** Exact provider store ID to transmit (null = none sent). */
   pickupProviderStoreId: string | null;
   storeId?: string;
}

/**
 * Resolve an EXPLICITLY selected pickup location for booking.
 * Returns null for legacy no-location booking. Hard-fails when
 * the location is missing/deleted or a required provider ID is
 * absent — never guesses a default.
 */
export async function resolvePickupForBooking(
   db: any,
   provider: CourierProviderId,
   pickupLocationId: string | null | undefined,
): Promise<ResolvedPickup | null> {
   if (!pickupLocationId) return null;
   let row: any = null;
   try {
      row = await db.courierPickupLocation.findFirst({
         where: { id: pickupLocationId, isDeleted: false },
      });
   } catch {
      throw pickupError(
         "COURIER_PICKUP_UNAVAILABLE",
         "Pickup locations are not available yet. Run the approved database update first.",
      );
   }
   if (!row)
      throw pickupError(
         "COURIER_PICKUP_NOT_FOUND",
         "The selected pickup location does not exist or was deleted.",
      );
   if (provider === "pathao" && !row.pathaoStoreId)
      throw pickupError(
         "COURIER_PICKUP_ID_MISSING",
         `Pickup location "${row.name}" has no Pathao Store ID. Add it in Settings → Courier → Pickup & Warehouse, or book without selecting a pickup location.`,
      );
   const storeId =
      provider === "pathao"
         ? String(row.pathaoStoreId)
         : provider === "redx" && row.redxPickupStoreId
           ? String(row.redxPickupStoreId)
           : undefined;
   return {
      pickupLocationId: row.id,
      pickupNameSnapshot: row.name,
      pickupProviderStoreId: storeId ?? null,
      storeId,
   };
}

/**
 * REDX charge-quote pickup area: explicit location hard-fails
 * without an area ID; no explicit location falls back to the
 * default location's area (quotes were previously impossible);
 * otherwise undefined and the adapter rejects honestly.
 */
export async function resolvePickupAreaForQuote(
   db: any,
   pickupLocationId: string | null | undefined,
): Promise<number | undefined> {
   try {
      if (pickupLocationId) {
         const row = await db.courierPickupLocation.findFirst({
            where: { id: pickupLocationId, isDeleted: false },
            select: { name: true, redxPickupAreaId: true },
         });
         if (!row)
            throw pickupError(
               "COURIER_PICKUP_NOT_FOUND",
               "The selected pickup location does not exist or was deleted.",
            );
         if (!row.redxPickupAreaId)
            throw pickupError(
               "COURIER_PICKUP_ID_MISSING",
               `Pickup location "${row.name}" has no REDX pickup area ID. Add it in Settings → Courier → Pickup & Warehouse.`,
            );
         return row.redxPickupAreaId;
      }
      const fallback = await db.courierPickupLocation.findFirst({
         where: { isDeleted: false, isDefault: true },
         select: { redxPickupAreaId: true },
      });
      return fallback?.redxPickupAreaId ?? undefined;
   } catch (err) {
      if (err instanceof CourierError) throw err;
      // Table not pushed yet: quotes stay unavailable, not fake.
      return undefined;
   }
}

/**
 * REDX pickup-store import mapping (explicit, admin-confirmed).
 * A provider store becomes a pickup location only when an admin
 * selects it by ID and confirms; listing stores never creates
 * anything. Existing locations with the same REDX store ID are
 * skipped (never overwritten), and name clashes get the store
 * ID appended rather than failing the whole import.
 */
export interface RedxStoreLike {
   id: number;
   name: string;
   address?: string | null;
   areaName?: string | null;
   areaId?: number | null;
   phone?: string | null;
}

export function mapRedxStoreToPickup(store: RedxStoreLike): PickupLocationInput {
   return {
      name: String(store.name || "").trim().slice(0, 100) || `REDX store ${store.id}`,
      address: store.address ?? null,
      area: store.areaName ?? null,
      phone: store.phone ?? null,
      redxPickupStoreId: store.id,
      redxPickupAreaId:
         typeof store.areaId === "number" && Number.isInteger(store.areaId) && store.areaId > 0
            ? store.areaId
            : null,
      isDefault: false,
   };
}

export async function importRedxPickupStores(
   input: { stores: RedxStoreLike[]; selectedStoreIds: number[]; confirm: boolean },
   actor: AuditActor,
   db: any = prisma,
): Promise<{ created: any[]; skipped: { storeId: number; reason: string }[] }> {
   if (input.confirm !== true)
      throw pickupError(
         "COURIER_PICKUP_IMPORT_CONFIRM_REQUIRED",
         "Importing REDX pickup stores requires explicit confirmation. Nothing was created.",
      );
   const selected = [...new Set(input.selectedStoreIds || [])]
      .filter((id) => Number.isInteger(id) && id > 0)
      .slice(0, 50);
   if (selected.length === 0)
      throw pickupError("COURIER_PICKUP_INVALID", "Select at least one REDX pickup store to import.");
   const byId = new Map((input.stores || []).map((s) => [s.id, s]));
   const created: any[] = [];
   const skipped: { storeId: number; reason: string }[] = [];
   for (const storeId of selected) {
      const store = byId.get(storeId);
      if (!store) {
         skipped.push({ storeId, reason: "Store was not in the provider list just fetched." });
         continue;
      }
      const existing = await db.courierPickupLocation.findFirst({
         where: { isDeleted: false, redxPickupStoreId: storeId },
         select: { id: true, name: true },
      }).catch(() => null);
      if (existing) {
         skipped.push({ storeId, reason: `Already imported as "${existing.name}".` });
         continue;
      }
      const mapped = mapRedxStoreToPickup(store);
      try {
         created.push(await createPickupLocation(mapped, actor, db));
      } catch (err: any) {
         if (err?.code === "COURIER_PICKUP_NAME_TAKEN") {
            try {
               created.push(await createPickupLocation(
                  { ...mapped, name: `${mapped.name} (REDX ${storeId})`.slice(0, 100) },
                  actor, db,
               ));
               continue;
            } catch { /* fall through to skip */ }
         }
         skipped.push({ storeId, reason: err instanceof Error ? err.message : "Import failed." });
      }
   }
   return { created, skipped };
}
