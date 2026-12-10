/**
 * Courier keys inside StoreSetting.customConfig that a generic
 * settings save must never silently wipe or roll back.
 *
 * The settings form replaces the whole customConfig blob, so a
 * partial body (or a stale tab that loaded before an admin
 * enabled booking/automation) would otherwise delete the
 * live-booking switches and the automation config, and could
 * drop the reconcile lock mid-run. Preservation rule:
 *  - booking switches + courierAutomation: the incoming value
 *    wins only when an admin explicitly sends the key;
 *    otherwise the stored value is restored (and a non-admin
 *    supplied value with nothing stored is dropped — the
 *    settings route additionally 403s that case up front);
 *  - courierReconcileLock: internal state, never client-owned —
 *    the stored lock is always restored and a client-supplied
 *    lock is always dropped.
 */
import { COURIER_BOOKING_SETTING_KEYS } from "./config";
import { COURIER_AUTOMATION_KEY } from "./automationConfig";

export const COURIER_RECONCILE_LOCK_KEY = "courierReconcileLock";

export const COURIER_ADMIN_PRESERVED_KEYS: readonly string[] = [
   ...COURIER_BOOKING_SETTING_KEYS,
   COURIER_AUTOMATION_KEY,
];

function isPlainObject(v: unknown): v is Record<string, unknown> {
   return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * Mutates and returns `incoming` (a plain object) with the
 * preserved courier keys resolved against `stored`.
 */
export function preserveCourierCustomConfig(
   stored: unknown,
   incoming: Record<string, unknown>,
   isAdmin: boolean,
): Record<string, unknown> {
   const storedCfg = isPlainObject(stored) ? stored : {};
   for (const key of COURIER_ADMIN_PRESERVED_KEYS) {
      if (isAdmin && key in incoming) continue;
      if (key in storedCfg) incoming[key] = storedCfg[key];
      else delete incoming[key];
   }
   if (COURIER_RECONCILE_LOCK_KEY in storedCfg) {
      incoming[COURIER_RECONCILE_LOCK_KEY] =
         storedCfg[COURIER_RECONCILE_LOCK_KEY];
   } else {
      delete incoming[COURIER_RECONCILE_LOCK_KEY];
   }
   return incoming;
}
