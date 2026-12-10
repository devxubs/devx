/**
 * Courier automation configuration (Phase 6) — server-side.
 * Stored in StoreSetting.customConfig under `courierAutomation`.
 * Every switch defaults OFF: missing/non-boolean = disabled.
 * Admin-only writes enforced in settings + automation routes.
 */
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "./config";

export const COURIER_AUTOMATION_KEY = "courierAutomation";

export interface AssignmentRule {
   id: string;
   /** Destination match: district/city/area name contains (case-insensitive). */
   destinationContains?: string;
   minWeightKg?: number;
   maxWeightKg?: number;
   minCod?: number;
   maxCod?: number;
   /** Ordered provider preference; first eligible wins. */
   providers: CourierProviderId[];
}

export interface CourierAutomationConfig {
   recommendationEnabled: boolean;
   assignmentEnabled: boolean;
   autoRetryEnabled: boolean;
   trackingSyncEnabled: boolean;
   /** Admin priority order for recommendation tie-breaks. */
   providerPriority: CourierProviderId[];
   assignmentRules: AssignmentRule[];
   autoRetryMaxAttempts: number;
   autoRetryCooldownMinutes: number;
   autoRetryBaseBackoffMinutes: number;
   /** Provider-aware polling intervals (minutes). */
   syncIntervalMinutes: Record<CourierProviderId, number>;
}

export const DEFAULT_AUTOMATION_CONFIG: CourierAutomationConfig = {
   recommendationEnabled: false,
   assignmentEnabled: false,
   autoRetryEnabled: false,
   trackingSyncEnabled: false,
   providerPriority: [...COURIER_PROVIDER_IDS],
   assignmentRules: [],
   autoRetryMaxAttempts: 3,
   autoRetryCooldownMinutes: 15,
   autoRetryBaseBackoffMinutes: 5,
   syncIntervalMinutes: {
      steadfast: 60, // webhook primary
      pathao: 30, // polling
      redx: 60, // webhook primary
      ecourier: 30, // polling
      taratari: 0, // create-only: never polled
   },
};

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
   const n = typeof v === "number" ? Math.floor(v) : NaN;
   return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function validProviders(v: unknown): CourierProviderId[] {
   if (!Array.isArray(v)) return [];
   const seen = new Set<string>();
   return v.filter((x): x is CourierProviderId => {
      if (typeof x !== "string" || seen.has(x)) return false;
      seen.add(x);
      return (COURIER_PROVIDER_IDS as string[]).includes(x);
   });
}

export function resolveAutomationConfig(customConfig: unknown): CourierAutomationConfig {
   const cfg =
      customConfig && typeof customConfig === "object" && !Array.isArray(customConfig)
         ? (customConfig as Record<string, unknown>)
         : {};
   const raw =
      cfg[COURIER_AUTOMATION_KEY] &&
      typeof cfg[COURIER_AUTOMATION_KEY] === "object" &&
      !Array.isArray(cfg[COURIER_AUTOMATION_KEY])
         ? (cfg[COURIER_AUTOMATION_KEY] as Record<string, unknown>)
         : {};
   const d = DEFAULT_AUTOMATION_CONFIG;
   const priority = validProviders(raw.providerPriority);
   const intervalsRaw =
      raw.syncIntervalMinutes && typeof raw.syncIntervalMinutes === "object"
         ? (raw.syncIntervalMinutes as Record<string, unknown>)
         : {};
   const rules: AssignmentRule[] = Array.isArray(raw.assignmentRules)
      ? raw.assignmentRules
           .filter((r: any) => r && typeof r === "object" && validProviders(r.providers).length > 0)
           .slice(0, 50)
           .map((r: any, i: number) => ({
              id: typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 64) : `rule-${i + 1}`,
              destinationContains:
                 typeof r.destinationContains === "string" && r.destinationContains.trim()
                    ? r.destinationContains.trim().slice(0, 120)
                    : undefined,
              minWeightKg: typeof r.minWeightKg === "number" && r.minWeightKg >= 0 ? r.minWeightKg : undefined,
              maxWeightKg: typeof r.maxWeightKg === "number" && r.maxWeightKg >= 0 ? r.maxWeightKg : undefined,
              minCod: typeof r.minCod === "number" && r.minCod >= 0 ? r.minCod : undefined,
              maxCod: typeof r.maxCod === "number" && r.maxCod >= 0 ? r.maxCod : undefined,
              providers: validProviders(r.providers),
           }))
      : [];
   return {
      recommendationEnabled: raw.recommendationEnabled === true,
      assignmentEnabled: raw.assignmentEnabled === true,
      autoRetryEnabled: raw.autoRetryEnabled === true,
      trackingSyncEnabled: raw.trackingSyncEnabled === true,
      providerPriority: priority.length ? priority : [...d.providerPriority],
      assignmentRules: rules,
      autoRetryMaxAttempts: clampInt(raw.autoRetryMaxAttempts, 0, 10, d.autoRetryMaxAttempts),
      autoRetryCooldownMinutes: clampInt(raw.autoRetryCooldownMinutes, 1, 1440, d.autoRetryCooldownMinutes),
      autoRetryBaseBackoffMinutes: clampInt(raw.autoRetryBaseBackoffMinutes, 1, 1440, d.autoRetryBaseBackoffMinutes),
      syncIntervalMinutes: Object.fromEntries(
         COURIER_PROVIDER_IDS.map((id) => [
            id,
            id === "taratari"
               ? 0
               : clampInt(intervalsRaw[id], 5, 1440, d.syncIntervalMinutes[id]),
         ]),
      ) as Record<CourierProviderId, number>,
   };
}

/** Validate an incoming automation config object. Returns error or null. */
export function validateAutomationConfig(value: unknown): string | null {
   if (value === undefined) return null;
   if (!value || typeof value !== "object" || Array.isArray(value))
      return "courierAutomation must be an object.";
   const raw = value as Record<string, unknown>;
   for (const k of ["recommendationEnabled", "assignmentEnabled", "autoRetryEnabled", "trackingSyncEnabled"])
      if (k in raw && typeof raw[k] !== "boolean") return `${k} must be true or false.`;
   for (const k of ["autoRetryMaxAttempts", "autoRetryCooldownMinutes", "autoRetryBaseBackoffMinutes"])
      if (k in raw && (typeof raw[k] !== "number" || !Number.isFinite(raw[k] as number)))
         return `${k} must be a number.`;
   if ("assignmentRules" in raw && !Array.isArray(raw.assignmentRules))
      return "assignmentRules must be an array.";
   if (Array.isArray(raw.assignmentRules) && raw.assignmentRules.length > 50)
      return "assignmentRules is limited to 50 rules.";
   return null;
}
