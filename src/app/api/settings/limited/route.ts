import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { sanitizeCustomConfig } from "@src/lib/customConfig";
import {
   findRestrictedLimitedKeys,
   mergeLimitedConfig,
   pickLimitedSettings,
} from "@src/lib/limitedSettings";
import { validateOrderCreateDefaultsInConfig } from "@src/lib/orderStatusDisplay";
import {
   applyNotificationSoundGlobals,
   pickNotificationSoundGlobals,
   validateNotificationPrefsInConfig,
} from "@src/lib/notificationPrefs";
import {
   logAudit,
   auditActorFromContext,
   requestAuditContext,
   buildChanges,
} from "@src/lib/audit";

/** Raised inside the write transaction for a 400-mapped validation
 *  failure (keeps the transaction rolled back). */
class LimitedValidationError extends Error {}

/**
 * PUT /api/settings/limited — the ONLY store-settings write
 * available to users WITHOUT the general settings permission.
 *
 * Authorization model: any ACTIVE session may call this route,
 * but the body may contain ONLY the limited whitelist (see
 * src/lib/limitedSettings.ts) — the POS operational subset
 * (Strict Stock Validation, Order Display & Sorting, Order
 * Creation Defaults). Any restricted key rejects the whole
 * request with 403 and writes nothing. The config subset is
 * MERGED into the stored customConfig server-side, so restricted
 * configuration is preserved byte-for-byte.
 *
 * One deliberate exception (2026-12-06): notificationPrefs may
 * ride along as a SOUND-ONLY carrier — every authenticated role
 * may change the notification sound globals (soundEnabled,
 * defaultSoundId, messageSoundId). The route extracts just
 * those fields and merges them over the stored prefs; any
 * other prefs content in the carrier is discarded, never
 * stored. enableLowStockAlert and everything else in
 * Notifications & System stay restricted. Full settings writes
 * stay on PUT /api/settings behind the settings permission,
 * unchanged.
 */
export async function PUT(request: NextRequest) {
   const gate = await requireActiveSession(request);
   if (gate instanceof NextResponse) return gate;

   let body: unknown;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json(
         { error: "Validation error", message: "Request body must be valid JSON." },
         { status: 400 },
      );
   }

   // Fail closed: a single restricted key rejects the whole write.
   const restricted = findRestrictedLimitedKeys(body);
   if (restricted.length > 0) {
      return NextResponse.json(
         {
            error: "Forbidden",
            message: `These settings require the settings permission: ${restricted.join(", ")}`,
         },
         { status: 403 },
      );
   }

   const { data, config } = pickLimitedSettings(body);
   // Sound carrier: pulled OUT of the wholesale-merge subset —
   // only its three sound globals are ever applied (below).
   const soundCarrier = config.notificationPrefs;
   delete config.notificationPrefs;
   const soundSubset =
      soundCarrier !== undefined
         ? pickNotificationSoundGlobals(soundCarrier)
         : null;
   const dataToUpdate: Record<string, unknown> = {};
   if (data.enableStockValidation !== undefined) {
      dataToUpdate.enableStockValidation = Boolean(data.enableStockValidation);
   }

   try {
      const auditCtx = requestAuditContext(request);
      await prisma.$transaction(async (tx) => {
         const before = await tx.storeSetting.findUnique({
            where: { id: "default" },
         });

         if (
            Object.keys(config).length > 0 ||
            (soundSubset && Object.keys(soundSubset).length > 0)
         ) {
            const mergedRecord: Record<string, unknown> = {
               ...mergeLimitedConfig(before?.customConfig ?? null, config),
            };
            if (soundSubset && Object.keys(soundSubset).length > 0) {
               mergedRecord.notificationPrefs = applyNotificationSoundGlobals(
                  before?.customConfig ?? null,
                  soundSubset,
               );
            }
            const merged = sanitizeCustomConfig(mergedRecord);
            const verdict = validateOrderCreateDefaultsInConfig(merged);
            if (!verdict.ok) {
               throw new LimitedValidationError(verdict.message);
            }
            const prefsVerdict = validateNotificationPrefsInConfig(merged);
            if (!prefsVerdict.ok) {
               throw new LimitedValidationError(prefsVerdict.message);
            }
            dataToUpdate.customConfig = merged;
         }

         const result = await tx.storeSetting.upsert({
            where: { id: "default" },
            update: dataToUpdate,
            create: { id: "default", ...dataToUpdate },
         });

         // Audit in the same transaction, mirroring PUT
         // /api/settings (customConfig compared by serialised form).
         const diffFields = Object.keys(dataToUpdate);
         if (diffFields.length > 0) {
            const snapshot = (row: any) =>
               row
                  ? {
                       ...row,
                       customConfig:
                          row.customConfig != null
                             ? JSON.stringify(row.customConfig)
                             : null,
                    }
                  : null;
            if (!before) {
               await logAudit(tx, {
                  actor: auditActorFromContext(gate),
                  action: "CREATE",
                  entityType: "SETTING",
                  entityId: result.id,
                  summary: "Store settings created (limited settings)",
                  ...auditCtx,
               });
            } else {
               const changes = buildChanges(snapshot(before), snapshot(result), diffFields);
               if (changes) {
                  await logAudit(tx, {
                     actor: auditActorFromContext(gate),
                     action: "UPDATE",
                     entityType: "SETTING",
                     entityId: result.id,
                     summary: "Store settings updated (limited settings)",
                     changes,
                     ...auditCtx,
                  });
               }
            }
         }
      });
   } catch (error) {
      if (error instanceof LimitedValidationError) {
         return NextResponse.json(
            { error: "Validation error", message: error.message },
            { status: 400 },
         );
      }
      return NextResponse.json({ error: "Failed to update settings" }, { status: 500 });
   }

   return NextResponse.json({ success: true });
}
