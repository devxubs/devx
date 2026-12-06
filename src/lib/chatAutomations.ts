import {
   AUTOMATION_IDS,
   getAutomationDefinition,
   isMandatoryField,
   type AutomationDefinition,
} from "./automations/registry";
import { automationCommandName } from "./automations/templates";

/**
 * Chat Automations configuration — Phase B.
 *
 * Stored in StoreSetting.customConfig under the
 * "chatAutomations" key (no schema change). The value is
 * server-versioned: clients read the current version, edit
 * group configuration, and submit it back with the version
 * they based their edit on (baseVersion). The dedicated API
 * (src/app/api/settings/chat-automations) compares and
 * writes atomically inside one transaction; a stale
 * baseVersion is a 409, never a silent overwrite.
 *
 * The generic settings save NEVER writes this key — the
 * settings route preserves the stored value inside its own
 * transaction, exactly as it does for quickReplies.
 *
 * Configuration is data, never code: summary templates are
 * plain text and nothing in this module evaluates them.
 */

export const CHAT_AUTOMATIONS_KEY = "chatAutomations";
export const MAX_AUTOMATION_GROUPS = 200;
export const MAX_SUMMARY_TEMPLATE_LENGTH = 1000;
export const MAX_CODE_TEMPLATE_LENGTH = 10000;
export const MAX_CHAT_AUTOMATIONS_BYTES = 128 * 1024;
export const CHAT_AUTOMATIONS_HISTORY_LIMIT = 5;

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface AutomationFieldConfig {
   required?: boolean;
   hidden?: boolean;
}

export interface AutomationGroupEntry {
   enabled: boolean;
   /**
    * The automation's single command template (plain text,
    * e.g. "@order{ ... }"). Stored, never evaluated.
    * Added by the Phase B UI redesign; the legacy fields
    * below remain valid stored configuration and are
    * preserved untouched by the new UI.
    */
   codeTemplate?: string;
   fields?: Record<string, AutomationFieldConfig>;
   defaults?: Record<string, unknown>;
   postSummary?: boolean;
   summaryTemplate?: string;
}

export interface AutomationGroupConfig {
   automations: Record<string, AutomationGroupEntry>;
}

export type ChatAutomationsGroups = Record<string, AutomationGroupConfig>;

export interface ChatAutomationsHistoryEntry {
   version: number;
   actorId: string;
   timestamp: string;
   snapshot: ChatAutomationsGroups;
}

export interface ChatAutomationsConfig {
   version: number;
   groups: ChatAutomationsGroups;
   history: ChatAutomationsHistoryEntry[];
}

export const EMPTY_CHAT_AUTOMATIONS: ChatAutomationsConfig = {
   version: 0,
   groups: {},
   history: [],
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
   return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clone<T>(value: T): T {
   return JSON.parse(JSON.stringify(value)) as T;
}

export type ValidationResult =
   | { ok: true; groups: ChatAutomationsGroups }
   | { ok: false; message: string };

function validateDefaultValue(
   def: AutomationDefinition,
   fieldKey: string,
   value: unknown,
): string | null {
   const field = def.fields.find((f) => f.key === fieldKey);
   if (!field) return `Unknown field "${fieldKey}" for automation "${def.id}".`;
   if (field.kind !== "input" || !field.supportsDefault) {
      return `Field "${fieldKey}" of automation "${def.id}" does not support a configured default.`;
   }
   switch (field.type) {
      case "string":
      case "text":
         if (typeof value !== "string" || value.length > 500) {
            return `Default for "${fieldKey}" must be a string of at most 500 characters.`;
         }
         return null;
      case "number":
      case "money":
         if (typeof value !== "number" || !Number.isFinite(value)) {
            return `Default for "${fieldKey}" must be a finite number.`;
         }
         return null;
      case "boolean":
         if (typeof value !== "boolean") {
            return `Default for "${fieldKey}" must be true or false.`;
         }
         return null;
      case "select":
         if (typeof value !== "string") {
            return `Default for "${fieldKey}" must be a string.`;
         }
         if (field.options && !field.options.includes(value)) {
            return `Default for "${fieldKey}" must be one of: ${field.options.join(", ")}.`;
         }
         return null;
      default:
         return `Field "${fieldKey}" of automation "${def.id}" cannot have a configured default.`;
   }
}

/**
 * Validate a client-submitted groups object (the editable
 * part of the configuration). Pure and total: any structural
 * problem, unknown automation ID, unsupported field, or
 * limit breach is a named rejection — never a partial
 * acceptance. Returns a normalized deep copy on success.
 */
export function validateChatAutomationsGroups(
   input: unknown,
   opts?: { coerceMandatory?: boolean },
): ValidationResult {
   if (!isPlainObject(input)) {
      return { ok: false, message: "Configuration groups must be an object." };
   }
   const groupIds = Object.keys(input);
   if (groupIds.length > MAX_AUTOMATION_GROUPS) {
      return {
         ok: false,
         message: `At most ${MAX_AUTOMATION_GROUPS} groups can be configured.`,
      };
   }
   const groups: ChatAutomationsGroups = {};
   for (const groupId of groupIds) {
      if (DANGEROUS_KEYS.has(groupId) || groupId.length === 0 || groupId.length > 100) {
         return { ok: false, message: `Invalid conversation ID "${groupId}".` };
      }
      const groupRaw = input[groupId];
      if (!isPlainObject(groupRaw)) {
         return { ok: false, message: `Group "${groupId}" must be an object.` };
      }
      const groupKeys = Object.keys(groupRaw);
      if (groupKeys.some((k) => k !== "automations")) {
         return { ok: false, message: `Group "${groupId}" has unsupported properties.` };
      }
      const automationsRaw = groupRaw.automations ?? {};
      if (!isPlainObject(automationsRaw)) {
         return { ok: false, message: `Group "${groupId}" automations must be an object.` };
      }
      const automations: Record<string, AutomationGroupEntry> = {};
      for (const automationId of Object.keys(automationsRaw)) {
         if (!AUTOMATION_IDS.has(automationId)) {
            return { ok: false, message: `Unknown automation ID "${automationId}".` };
         }
         const def = getAutomationDefinition(automationId)!;
         const entryRaw = automationsRaw[automationId];
         if (!isPlainObject(entryRaw)) {
            return { ok: false, message: `Automation "${automationId}" configuration must be an object.` };
         }
         const allowed = new Set(["enabled", "codeTemplate", "fields", "defaults", "postSummary", "summaryTemplate"]);
         if (Object.keys(entryRaw).some((k) => !allowed.has(k))) {
            return { ok: false, message: `Automation "${automationId}" has unsupported properties.` };
         }
         const entry: AutomationGroupEntry = { enabled: false };
         if (entryRaw.codeTemplate !== undefined) {
            if (typeof entryRaw.codeTemplate !== "string") {
               return { ok: false, message: `Automation "${automationId}" codeTemplate must be text.` };
            }
            if (entryRaw.codeTemplate.length > MAX_CODE_TEMPLATE_LENGTH) {
               return {
                  ok: false,
                  message: `Code templates are limited to ${MAX_CODE_TEMPLATE_LENGTH} characters.`,
               };
            }
            // Structural check only — the template is plain
            // text and is never parsed or evaluated in this
            // phase. It must open with the automation's own
            // command prefix and close its block.
            const trimmed = entryRaw.codeTemplate.trim();
            const prefix = new RegExp(
               `^@${automationCommandName(automationId)}\\s*\\{`,
            );
            if (!prefix.test(trimmed) || !trimmed.endsWith("}")) {
               return {
                  ok: false,
                  message: `Automation "${automationId}" code template must start with "@${automationCommandName(automationId)}{" and end with "}".`,
               };
            }
            entry.codeTemplate = entryRaw.codeTemplate;
         }
         if (entryRaw.enabled !== undefined) {
            if (typeof entryRaw.enabled !== "boolean") {
               return { ok: false, message: `Automation "${automationId}" enabled must be true or false.` };
            }
            entry.enabled = entryRaw.enabled;
         }
         if (entryRaw.fields !== undefined) {
            if (!isPlainObject(entryRaw.fields)) {
               return { ok: false, message: `Automation "${automationId}" fields must be an object.` };
            }
            const fields: Record<string, AutomationFieldConfig> = {};
            for (const fieldKey of Object.keys(entryRaw.fields)) {
               if (!def.fields.some((f) => f.key === fieldKey)) {
                  return { ok: false, message: `Unknown field "${fieldKey}" for automation "${automationId}".` };
               }
               const fieldCfg = (entryRaw.fields as Record<string, unknown>)[fieldKey];
               if (!isPlainObject(fieldCfg)) {
                  return { ok: false, message: `Field "${fieldKey}" configuration must be an object.` };
               }
               if (Object.keys(fieldCfg).some((k) => k !== "required" && k !== "hidden")) {
                  return { ok: false, message: `Field "${fieldKey}" configuration has unsupported properties.` };
               }
               const normalized: AutomationFieldConfig = {};
               if (fieldCfg.required !== undefined) {
                  if (typeof fieldCfg.required !== "boolean") {
                     return { ok: false, message: `Field "${fieldKey}" required must be true or false.` };
                  }
                  // Mandatory fields (route-required, or
                  // automationRequired where the route has a
                  // documented gap) can never be Optional.
                  // Client writes that try are rejected;
                  // stored legacy data is coerced on read
                  // (coerceMandatory) so existing group
                  // configurations stay compatible.
                  if (fieldCfg.required === false && isMandatoryField(def, fieldKey)) {
                     if (!opts?.coerceMandatory) {
                        return {
                           ok: false,
                           message: `Field "${fieldKey}" of automation "${automationId}" is always required and cannot be made optional.`,
                        };
                     }
                     normalized.required = true;
                  } else {
                     normalized.required = fieldCfg.required;
                  }
               }
               if (fieldCfg.hidden !== undefined) {
                  if (typeof fieldCfg.hidden !== "boolean") {
                     return { ok: false, message: `Field "${fieldKey}" hidden must be true or false.` };
                  }
                  normalized.hidden = fieldCfg.hidden;
               }
               fields[fieldKey] = normalized;
            }
            entry.fields = fields;
         }
         if (entryRaw.defaults !== undefined) {
            if (!isPlainObject(entryRaw.defaults)) {
               return { ok: false, message: `Automation "${automationId}" defaults must be an object.` };
            }
            const defaults: Record<string, unknown> = {};
            for (const fieldKey of Object.keys(entryRaw.defaults)) {
               const problem = validateDefaultValue(
                  def,
                  fieldKey,
                  (entryRaw.defaults as Record<string, unknown>)[fieldKey],
               );
               if (problem) return { ok: false, message: problem };
               defaults[fieldKey] = (entryRaw.defaults as Record<string, unknown>)[fieldKey];
            }
            entry.defaults = defaults;
         }
         if (entryRaw.postSummary !== undefined) {
            if (typeof entryRaw.postSummary !== "boolean") {
               return { ok: false, message: `Automation "${automationId}" postSummary must be true or false.` };
            }
            if (entryRaw.postSummary && !def.supportsSummary) {
               return { ok: false, message: `Automation "${automationId}" does not support summary messages.` };
            }
            entry.postSummary = entryRaw.postSummary;
         }
         if (entryRaw.summaryTemplate !== undefined) {
            if (typeof entryRaw.summaryTemplate !== "string") {
               return { ok: false, message: `Automation "${automationId}" summaryTemplate must be text.` };
            }
            if (entryRaw.summaryTemplate.length > MAX_SUMMARY_TEMPLATE_LENGTH) {
               return {
                  ok: false,
                  message: `Summary templates are limited to ${MAX_SUMMARY_TEMPLATE_LENGTH} characters.`,
               };
            }
            entry.summaryTemplate = entryRaw.summaryTemplate;
         }
         automations[automationId] = entry;
      }
      groups[groupId] = { automations };
   }
   if (JSON.stringify({ groups }).length > MAX_CHAT_AUTOMATIONS_BYTES) {
      return { ok: false, message: "Configuration exceeds the maximum size of 128 KB." };
   }
   return { ok: true, groups };
}

/**
 * Normalize a STORED chatAutomations value (our own writes,
 * but read defensively). Invalid stored data degrades to the
 * empty configuration instead of throwing — readers must
 * never break because of a corrupt config value.
 */
export function parseChatAutomations(raw: unknown): ChatAutomationsConfig {
   if (!isPlainObject(raw)) return clone(EMPTY_CHAT_AUTOMATIONS);
   const version =
      typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version >= 0
         ? raw.version
         : 0;
   const groupsVerdict = validateChatAutomationsGroups(raw.groups ?? {}, { coerceMandatory: true });
   const groups = groupsVerdict.ok ? groupsVerdict.groups : {};
   const history: ChatAutomationsHistoryEntry[] = [];
   if (Array.isArray(raw.history)) {
      for (const item of raw.history) {
         if (!isPlainObject(item)) continue;
         if (typeof item.version !== "number" || !Number.isInteger(item.version)) continue;
         if (typeof item.actorId !== "string" || typeof item.timestamp !== "string") continue;
         const snapshotVerdict = validateChatAutomationsGroups(item.snapshot ?? {}, { coerceMandatory: true });
         if (!snapshotVerdict.ok) continue;
         history.push({
            version: item.version,
            actorId: item.actorId,
            timestamp: item.timestamp,
            snapshot: snapshotVerdict.groups,
         });
      }
   }
   return {
      version,
      groups,
      history: history.slice(-CHAT_AUTOMATIONS_HISTORY_LIMIT),
   };
}

export type BuildResult =
   | { ok: true; config: ChatAutomationsConfig }
   | { ok: false; message: string };

/**
 * Build the next stored configuration for an accepted write:
 * version increments by exactly one (server-controlled),
 * the new state is appended to history (latest five kept),
 * and the total serialized size stays within the cap —
 * if appending history would breach it, the OLDEST
 * snapshots are dropped first (history retention is
 * best-effort under the size cap; the five-snapshot rule is
 * the normal limit).
 */
export function buildNextChatAutomations(
   stored: ChatAutomationsConfig,
   groups: ChatAutomationsGroups,
   actorId: string,
   timestamp: string,
): BuildResult {
   const version = stored.version + 1;
   const history = [
      ...stored.history,
      { version, actorId, timestamp, snapshot: clone(groups) },
   ].slice(-CHAT_AUTOMATIONS_HISTORY_LIMIT);
   const config: ChatAutomationsConfig = { version, groups: clone(groups), history };
   while (
      JSON.stringify(config).length > MAX_CHAT_AUTOMATIONS_BYTES &&
      config.history.length > 0
   ) {
      config.history = config.history.slice(1);
   }
   if (JSON.stringify(config).length > MAX_CHAT_AUTOMATIONS_BYTES) {
      return { ok: false, message: "Configuration exceeds the maximum size of 128 KB." };
   }
   return { ok: true, config };
}
