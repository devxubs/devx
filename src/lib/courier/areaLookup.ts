/**
 * Courier area lookup service — SERVER-SIDE ONLY.
 *
 * Exposes the adapters' existing documented location lookups
 * (Pathao city/zone/area hierarchy; REDX/eCourier/Taratari flat
 * or name-based lists) to staff pickers. Gating, in order:
 * capability declaration -> active API provider row ->
 * configured credentials. No fake/fallback data: an
 * unconfigured or inactive provider is an explicit error, and
 * provider responses are capped before leaving the server.
 * Lookup never books and never changes booking switches.
 */
import { prisma } from "@src/lib/prisma";
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "./config";
import { getCapabilityDeclaration } from "./capabilities";
import { getConfiguredApiProviders } from "./credentials";
import { CourierError } from "./errors";
import { capProviderField } from "./http";
import { getCourierProvider, type AnyCourierProvider } from "./index";
import { hasActiveApiProvider } from "./providers";
import type { CourierAreaLevel } from "./types";

export const MAX_AREA_LOCATIONS = 1000;

export interface AreaLookupDeps {
   db?: any;
   providerFactory?: (id: CourierProviderId) => Promise<AnyCourierProvider>;
   configuredProviders?: CourierProviderId[];
   activeProviders?: CourierProviderId[];
}

export function parseAreaLookupParams(params: {
   provider?: string | null;
   level?: string | null;
   parentId?: string | null;
}): { provider: CourierProviderId; level: CourierAreaLevel; parentId: string | null } {
   const provider = (params.provider || "pathao") as CourierProviderId;
   if (!COURIER_PROVIDER_IDS.includes(provider))
      throw new CourierError("COURIER_UNKNOWN_PROVIDER", `Unknown courier provider "${params.provider}".`);
   const level = (params.level || "city") as CourierAreaLevel;
   if (!["city", "zone", "area"].includes(level))
      throw new CourierError("COURIER_AREA_LEVEL_INVALID", "level must be city, zone or area.");
   const parentId = params.parentId?.trim() ? params.parentId.trim().slice(0, 80) : null;
   // Pathao hierarchy: zone needs a city id, area needs a zone id
   // (positive integers). Reject before any provider call.
   if (provider === "pathao" && level !== "city") {
      const n = Number(parentId);
      if (!parentId || !Number.isInteger(n) || n <= 0)
         throw new CourierError(
            "COURIER_AREA_PARENT_REQUIRED",
            `Pathao ${level} lookup requires the parent ${level === "zone" ? "city" : "zone"} ID. Select the ${level === "zone" ? "city" : "zone"} first.`,
         );
   }
   return { provider, level, parentId };
}

export async function lookupCourierAreas(
   input: { provider: CourierProviderId; level: CourierAreaLevel; parentId?: string | null },
   deps: AreaLookupDeps = {},
): Promise<{ provider: CourierProviderId; level: CourierAreaLevel; locations: { id: string | number; name: string }[]; truncated: boolean }> {
   const { provider, level } = input;
   if (!getCapabilityDeclaration(provider).areaLookup)
      throw new CourierError(
         "COURIER_AREA_UNSUPPORTED",
         `${provider} has no documented area-lookup API.`,
      );
   const db = deps.db ?? prisma;
   const active = deps.activeProviders
      ? deps.activeProviders.includes(provider)
      : await hasActiveApiProvider(db, provider);
   if (!active)
      throw new CourierError(
         "COURIER_PROVIDER_NOT_ACTIVE",
         `${provider} is not an active API courier. Add and activate it in Settings → Courier first.`,
      );
   const configured = deps.configuredProviders
      ? deps.configuredProviders.includes(provider)
      : (await getConfiguredApiProviders(db)).some((p) => p.provider === provider);
   if (!configured)
      throw new CourierError(
         "COURIER_NOT_CONFIGURED",
         `${provider} credentials are not configured, so its area list cannot be loaded. No locations are guessed.`,
      );
   const factory = deps.providerFactory ?? ((id) => getCourierProvider(id, process.env, db));
   const client: any = await factory(provider);
   if (typeof client.lookupAreas !== "function")
      throw new CourierError("COURIER_AREA_UNSUPPORTED", `${provider} area lookup is not implemented.`);
   const result = await client.lookupAreas({
      level,
      parentId: input.parentId ?? undefined,
   });
   const raw = Array.isArray(result?.locations) ? result.locations : [];
   const locations = raw
      .map((loc: any) => ({
         id: typeof loc?.id === "number" ? loc.id : capProviderField(loc?.id, 80),
         name: capProviderField(loc?.name, 120),
      }))
      .filter((loc: any) => loc.id !== null && loc.id !== "" && loc.name)
      .slice(0, MAX_AREA_LOCATIONS);
   return { provider, level, locations, truncated: raw.length > locations.length };
}
