import { prisma } from "@src/lib/prisma";
import {
   mergeStatusDefs,
   type OrderStatusDef,
} from "@src/lib/orderStatusRegistry";

/**
 * Server-side loading of the EFFECTIVE order status registry
 * (Custom Order Status). Reads OrderStatusDef and merges it
 * over the built-in system definitions via mergeStatusDefs.
 *
 * Resilience contract: if the table does not exist yet (the
 * Phase A db push has not been run on this database) or the
 * read fails for any reason, the built-in system definitions
 * are returned — order flows must never break because the
 * registry table is absent. System statuses always work;
 * custom statuses appear exactly when their rows do.
 */
export async function loadEffectiveStatusDefs(): Promise<OrderStatusDef[]> {
   try {
      const rows = await prisma.orderStatusDef.findMany({
         orderBy: { sortOrder: "asc" },
      });
      return mergeStatusDefs(
         rows.map((r) => ({
            key: r.key,
            label: r.label,
            sortOrder: r.sortOrder,
            isSystem: r.isSystem,
            isActive: r.isActive,
            color: r.color as OrderStatusDef["color"],
         })),
      );
   } catch {
      return mergeStatusDefs([]);
   }
}

/**
 * The permission candidates that gate status management —
 * exactly the list the Settings PUT gate (and the
 * canUpdateSettings capability) uses, per the approved
 * decision that the settings permission controls management.
 */
export const STATUS_MANAGE_PERMISSIONS = [
   "settings",
   "setting",
   "setting_update_setting",
   "setting_update",
] as const;
