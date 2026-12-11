/**
 * Derived Rule 9.3 verification state (Batch 2) — SERVER ONLY.
 *
 * `verified` is never the bare lastTestOk boolean: it requires
 * the stored HMAC fingerprint to match the fingerprint of the
 * CURRENT effective configuration (see verification.ts), so
 * environment changes, source flips and base-URL changes
 * invalidate stale verification at every gate. Legacy rows
 * without a fingerprint are unverified until a fresh
 * successful Test Connection. Fail-closed on any error.
 * Only booleans leave this module — never fingerprints.
 */
import { prisma } from "@src/lib/prisma";
import { SUPPORTED_ADAPTERS } from "./providers";
import { resolveVerificationFingerprint } from "./credentials";
import { isVerificationCurrent } from "./verification";
import type { CourierProviderId } from "./config";

type EnvLike = Record<string, string | undefined>;

export async function getProviderVerificationState(
   db: any,
   provider: CourierProviderId,
   env: EnvLike = process.env,
): Promise<{ active: boolean; verified: boolean }> {
   try {
      const row = await db.courierProvider.findFirst({
         where: { adapterId: provider, integrationType: "API", isActive: true },
         select: { id: true, lastTestOk: true, lastTestFingerprint: true },
      });
      if (!row) return { active: false, verified: false };
      if (row.lastTestOk !== true || !row.lastTestFingerprint) {
         return { active: true, verified: false };
      }
      const current = await resolveVerificationFingerprint(provider, db, env);
      return {
         active: true,
         verified: isVerificationCurrent(row, current.fingerprint),
      };
   } catch {
      return { active: false, verified: false };
   }
}

/** Adapter ids whose active API row is currently verified. */
export async function verifiedApiAdapterIds(
   db: any = prisma,
   env: EnvLike = process.env,
   includeInactive = false,
): Promise<Set<CourierProviderId>> {
   try {
      const rows = await db.courierProvider.findMany({
         where: {
            integrationType: "API",
            ...(includeInactive ? {} : { isActive: true }),
            adapterId: { not: null }, lastTestOk: true,
            lastTestFingerprint: { not: null },
         },
         select: { adapterId: true, lastTestOk: true, lastTestFingerprint: true },
      });
      const verified = new Set<CourierProviderId>();
      for (const row of rows) {
         if (!SUPPORTED_ADAPTERS.includes(row.adapterId)) continue;
         const current = await resolveVerificationFingerprint(
            row.adapterId, db, env,
         );
         if (isVerificationCurrent(row, current.fingerprint)) {
            verified.add(row.adapterId);
         }
      }
      return verified;
   } catch {
      return new Set();
   }
}
