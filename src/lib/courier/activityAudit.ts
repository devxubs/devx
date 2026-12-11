/**
 * Deferred Batch 1: courier provider / switch activity auditing
 * through the existing AuditLog infrastructure (no new table).
 *
 * Rows written here are the ones that were previously missing
 * entirely: provider configuration changes, active/inactive
 * changes, provider deletion (and blocked deletion attempts),
 * connection-test success/failure, and courier switch changes.
 *
 * Secret-free by construction: summaries and `changes` carry
 * provider names/ids, operation names, changed field/key NAMES
 * and switch booleans only — never credential values, tokens,
 * encrypted payloads, support contact details, or request
 * bodies. Provider free-text fields (description, support
 * phone/email/address, notes) are recorded by field name only.
 */
import {
   logAudit,
   logAuditStandalone,
   type AuditActor,
   type AuditRequestContext,
} from "../audit";
import { courierSwitchChanges } from "./activityLog";

export interface ProviderAuditSnapshot {
   id: string;
   name?: string | null;
   adapterId?: string | null;
   integrationType?: string | null;
   isActive?: boolean | null;
   [key: string]: unknown;
}

// Provider fields whose change is a configuration change worth
// recording (by name only). Mirrors validateProviderInput's
// output keys in ./providers.
export const PROVIDER_AUDIT_FIELDS = [
   "name",
   "displayName",
   "description",
   "logoUrl",
   "websiteUrl",
   "supportPhone",
   "supportEmail",
   "supportAddress",
   "integrationType",
   "adapterId",
   "credentialKey",
   "trackingEnabled",
   "trackingUrlTemplate",
   "deliveryConfig",
   "sortOrder",
] as const;

/** Field names that actually differ between two provider rows. */
export function providerChangedFields(
   before: Record<string, unknown> | null | undefined,
   after: Record<string, unknown> | null | undefined,
): string[] {
   return PROVIDER_AUDIT_FIELDS.filter(
      (f) =>
         JSON.stringify(before?.[f] ?? null) !==
         JSON.stringify(after?.[f] ?? null),
   );
}

function providerRef(p: ProviderAuditSnapshot): string {
   return String(p.name ?? p.adapterId ?? p.id).slice(0, 80);
}

/**
 * Audit one provider lifecycle action inside the caller's
 * transaction, so the row commits or rolls back with the
 * provider mutation itself.
 */
export async function logProviderActivity(
   tx: any,
   actor: AuditActor,
   provider: ProviderAuditSnapshot,
   operation:
      | "provider_created"
      | "provider_updated"
      | "provider_activated"
      | "provider_deactivated"
      | "provider_deleted",
   changedFields: string[] = [],
   ctx?: AuditRequestContext,
): Promise<void> {
   const verb =
      operation === "provider_created"
         ? "added"
         : operation === "provider_updated"
           ? "configuration updated"
           : operation === "provider_activated"
             ? "activated"
             : operation === "provider_deactivated"
               ? "deactivated"
               : "deleted";
   await logAudit(tx, {
      actor,
      action:
         operation === "provider_created"
            ? "CREATE"
            : operation === "provider_deleted"
              ? "DELETE"
              : "UPDATE",
      entityType: "COURIER_PROVIDER",
      entityId: provider.id,
      entityCustomId: providerRef(provider),
      summary: `Courier provider ${providerRef(provider)} ${verb}`,
      changes: {
         provider: provider.adapterId ?? providerRef(provider),
         adapterId: provider.adapterId ?? null,
         integrationType: provider.integrationType ?? null,
         operation,
         ...(changedFields.length ? { changedFields } : {}),
         ...(typeof provider.isActive === "boolean"
            ? { isActive: provider.isActive }
            : {}),
      },
      ipAddress: ctx?.ipAddress ?? null,
      userAgent: ctx?.userAgent ?? null,
   });
}

/**
 * Blocked deletion attempt: no mutation happened, so this is a
 * standalone best-effort row (a logging failure must not change
 * the 409 the caller already decided to return).
 */
export async function logProviderDeleteBlocked(
   actor: AuditActor,
   provider: ProviderAuditSnapshot,
   referenceCount: number,
   ctx?: AuditRequestContext,
   db?: any,
): Promise<void> {
   const entry = {
      actor,
      action: "DELETE",
      entityType: "COURIER_PROVIDER",
      entityId: provider.id,
      entityCustomId: providerRef(provider),
      summary: `Courier provider ${providerRef(provider)} deletion blocked (${referenceCount} referencing record(s))`,
      changes: {
         provider: provider.adapterId ?? providerRef(provider),
         adapterId: provider.adapterId ?? null,
         operation: "provider_delete_blocked",
         referenceCount,
      },
      ipAddress: ctx?.ipAddress ?? null,
      userAgent: ctx?.userAgent ?? null,
   } as const;
   if (db) await logAudit(db, entry);
   else await logAuditStandalone(entry);
}

/**
 * Connection-test outcome history. Standalone/best-effort: the
 * test result itself is the response, and a logging failure
 * must never turn a completed test into an error. Only the
 * provider, verified boolean and a coarse code are recorded —
 * never the provider message body, credentials, or tokens.
 */
export async function logConnectionTestActivity(
   actor: AuditActor,
   provider: string,
   verified: boolean,
   code?: string | null,
   ctx?: AuditRequestContext,
   db?: any,
): Promise<void> {
   const entry = {
      actor,
      action: "UPDATE",
      entityType: "COURIER_PROVIDER",
      entityId: provider,
      entityCustomId: provider,
      summary: `Courier connection test ${verified ? "succeeded" : "failed"} for ${provider}`,
      changes: {
         provider,
         adapterId: provider,
         operation: "connection_test",
         verified,
         ...(code ? { code: String(code).slice(0, 64) } : {}),
      },
      ipAddress: ctx?.ipAddress ?? null,
      userAgent: ctx?.userAgent ?? null,
   } as const;
   if (db) await logAudit(db, entry);
   else await logAuditStandalone(entry);
}

/**
 * Courier switch changes (live-booking master/per-provider,
 * module, automation switches) from a settings save. Writes
 * ONE dedicated row in the caller's transaction, only when a
 * switch actually changed; returns the changed switch keys.
 */
export async function logCourierSwitchChanges(
   tx: any,
   actor: AuditActor,
   beforeConfig: unknown,
   afterConfig: unknown,
   ctx?: AuditRequestContext,
): Promise<string[]> {
   const switches = courierSwitchChanges(beforeConfig, afterConfig);
   const keys = Object.keys(switches);
   if (keys.length === 0) return keys;
   await logAudit(tx, {
      actor,
      action: "UPDATE",
      entityType: "SETTING",
      entityId: "courier-switches",
      summary: "Courier switch changed",
      changes: { operation: "courier_switch_change", switches },
      ipAddress: ctx?.ipAddress ?? null,
      userAgent: ctx?.userAgent ?? null,
   });
   return keys;
}
