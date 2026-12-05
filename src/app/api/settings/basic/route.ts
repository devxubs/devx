import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { sanitizeCustomConfig } from "@src/lib/customConfig";
import {
   BASIC_CONFIG_TOGGLES,
   CURRENCY_SYMBOL_MAP,
   findRestrictedBasicKeys,
   mergeBasicConfig,
   pickBasicSettings,
} from "@src/lib/basicSettings";
import { validateCustomInvoiceTemplatesInConfig } from "@src/lib/customInvoiceTemplates";
import {
   logAudit,
   auditActorFromContext,
   requestAuditContext,
   buildChanges,
} from "@src/lib/audit";

/** Raised inside the write transaction for a 400-mapped validation
 *  failure (keeps the transaction rolled back). */
class BasicValidationError extends Error {}

/**
 * PUT /api/settings/basic — Basic Business Settings writes for
 * roles WITHOUT the general settings permission.
 *
 * Authorization model: any ACTIVE session may call this route, but
 * the body may contain ONLY the basic whitelist (see
 * src/lib/basicSettings.ts). Any restricted key — a top-level
 * column outside the whitelist or a customConfig key outside the
 * presentation subset — rejects the whole request with 403 and
 * writes nothing. The config subset is MERGED into the stored
 * customConfig server-side, so restricted configuration is
 * preserved byte-for-byte. Full settings writes stay on
 * PUT /api/settings behind the settings permission, unchanged.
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
   const restricted = findRestrictedBasicKeys(body);
   if (restricted.length > 0) {
      return NextResponse.json(
         {
            error: "Forbidden",
            message: `These settings require the settings permission: ${restricted.join(", ")}`,
         },
         { status: 403 },
      );
   }

   const { data, config } = pickBasicSettings(body);
   const dataToUpdate: Record<string, unknown> = {};

   // Column writes — same handling as PUT /api/settings for these
   // fields (storeName trimmed; currency change auto-maps the
   // symbol unless one is provided explicitly).
   for (const [field, value] of Object.entries(data)) {
      if (typeof value !== "string") {
         return NextResponse.json(
            { error: "Validation error", message: `${field} must be a string.` },
            { status: 400 },
         );
      }
   }
   if (data.storeName !== undefined) dataToUpdate.storeName = (data.storeName as string).trim();
   if (data.tagline !== undefined) dataToUpdate.tagline = data.tagline;
   if (data.logoUrl !== undefined) dataToUpdate.logoUrl = data.logoUrl;
   if (data.email !== undefined) dataToUpdate.email = data.email;
   if (data.phone !== undefined) dataToUpdate.phone = data.phone;
   if (data.address !== undefined) dataToUpdate.address = data.address;
   if (data.currency !== undefined) {
      dataToUpdate.currency = data.currency;
      dataToUpdate.currencySymbol =
         (data.currencySymbol as string) || CURRENCY_SYMBOL_MAP[data.currency as string] || data.currency;
   }
   if (data.currencySymbol !== undefined) dataToUpdate.currencySymbol = data.currencySymbol;
   if (data.invoiceHeader !== undefined) dataToUpdate.invoiceHeader = data.invoiceHeader;
   if (data.invoiceFooter !== undefined) dataToUpdate.invoiceFooter = data.invoiceFooter;

   // Config subset — toggles coerced like the main PUT coerces its
   // boolean columns; the string keys must be strings.
   const configSubset: Record<string, unknown> = {};
   for (const [key, value] of Object.entries(config)) {
      if (BASIC_CONFIG_TOGGLES.has(key)) {
         configSubset[key] = Boolean(value);
      } else if (key === "customInvoiceTemplates") {
         configSubset[key] = value; // validated against the merged config below
      } else {
         if (typeof value !== "string") {
            return NextResponse.json(
               { error: "Validation error", message: `${key} must be a string.` },
               { status: 400 },
            );
         }
         configSubset[key] = value;
      }
   }

   try {
      const auditCtx = requestAuditContext(request);
      await prisma.$transaction(async (tx) => {
         const before = await tx.storeSetting.findUnique({
            where: { id: "default" },
         });

         if (Object.keys(configSubset).length > 0) {
            const merged = sanitizeCustomConfig(
               mergeBasicConfig(before?.customConfig ?? null, configSubset),
            );
            const verdict = validateCustomInvoiceTemplatesInConfig(merged);
            if (!verdict.ok) {
               throw new BasicValidationError(verdict.message);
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
                  summary: "Store settings created (basic business settings)",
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
                     summary: "Store settings updated (basic business settings)",
                     changes,
                     ...auditCtx,
                  });
               }
            }
         }
      });
   } catch (error) {
      if (error instanceof BasicValidationError) {
         return NextResponse.json(
            { error: "Validation error", message: error.message },
            { status: 400 },
         );
      }
      return NextResponse.json({ error: "Failed to update settings" }, { status: 500 });
   }

   return NextResponse.json({ success: true });
}
