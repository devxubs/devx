// Limited Settings — the write whitelist for users WITHOUT the
// general settings permission (the corrected role-based model).
//
// Limited users can open Settings and use five sections (Sales &
// POS, Appearance & Theme, Notifications & System, Chat, Profile).
// Of those, only Sales & POS writes store settings, and only its
// operational subset:
//
//   - the enableStockValidation column (Strict Stock Validation)
//   - the Order Display & Sorting config keys
//   - the Order Creation Defaults config keys
//
// Everything else is restricted for limited users: Pricing & Fees
// (tax, discount, delivery), the Invoice Number Prefix, Payment
// Methods, order-status management, and Notifications & System —
// with ONE deliberate exception (2026-12-06): the notification
// SOUND globals (soundEnabled, defaultSoundId, messageSoundId)
// are changeable by every authenticated role. For limited users
// notificationPrefs may therefore appear in a limited write, but
// only as a sound-only carrier: the limited route extracts just
// those three fields and merges them over the stored prefs (see
// pickNotificationSoundGlobals / applyNotificationSoundGlobals
// in notificationPrefs.ts); the rest of notificationPrefs and
// enableLowStockAlert remain restricted. Appearance and Chat
// are per-device stores and never reach the server; Profile
// writes go through their own self-scoped endpoints.
//
// This module is the single source of truth: PUT
// /api/settings/limited enforces it server-side (any other key in
// the body rejects the whole request with 403) and the Settings
// Layout builds its limited save from it. Pure and client-safe.

/** StoreSetting columns a limited user may write. */
export const LIMITED_SETTING_COLUMNS = ["enableStockValidation"] as const;

/** customConfig keys a limited user may write. */
export const LIMITED_CONFIG_KEYS = [
   "orderStatusOrder",
   "orderStatusHidden",
   "orderListDefaultStatuses",
   "orderTableColumns",
   "orderCreateDefaultProductId",
   "orderCreateDefaultSource",
   "orderCreateDefaultStatus",
] as const;

const COLUMN_SET: ReadonlySet<string> = new Set(LIMITED_SETTING_COLUMNS);
const CONFIG_SET: ReadonlySet<string> = new Set(LIMITED_CONFIG_KEYS);

/**
 * customConfig keys a limited write may CARRY without being
 * merged wholesale: notificationPrefs is accepted only as the
 * sound-globals carrier described in the header — the limited
 * route extracts the sound fields and discards the rest.
 */
const CARRIER_CONFIG_KEYS: ReadonlySet<string> = new Set(["notificationPrefs"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
   return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Every key in a limited-settings request body that is NOT part
 * of the limited whitelist — top-level keys outside
 * LIMITED_SETTING_COLUMNS and customConfig keys outside
 * LIMITED_CONFIG_KEYS (reported as "customConfig.<key>"). An
 * empty result means the body is a pure limited write. A
 * non-object body reports ["<body>"].
 */
export function findRestrictedLimitedKeys(body: unknown): string[] {
   if (!isPlainObject(body)) return ["<body>"];
   const restricted: string[] = [];
   for (const key of Object.keys(body)) {
      if (key === "customConfig") continue;
      if (!COLUMN_SET.has(key)) restricted.push(key);
   }
   const cfg = body.customConfig;
   if (cfg !== undefined) {
      if (!isPlainObject(cfg)) {
         restricted.push("customConfig");
      } else {
         for (const key of Object.keys(cfg)) {
            if (!CONFIG_SET.has(key) && !CARRIER_CONFIG_KEYS.has(key)) {
               restricted.push(`customConfig.${key}`);
            }
         }
      }
   }
   return restricted;
}

/**
 * Split a (restricted-key-free) body into the column writes and
 * the customConfig subset. Presence-based: only keys actually
 * present in the body are picked, so a partial limited save never
 * rewrites fields the user did not touch.
 */
export function pickLimitedSettings(body: unknown): {
   data: Record<string, unknown>;
   config: Record<string, unknown>;
} {
   const data: Record<string, unknown> = {};
   const config: Record<string, unknown> = {};
   if (!isPlainObject(body)) return { data, config };
   for (const key of LIMITED_SETTING_COLUMNS) {
      if (body[key] !== undefined) data[key] = body[key];
   }
   const cfg = body.customConfig;
   if (isPlainObject(cfg)) {
      for (const key of LIMITED_CONFIG_KEYS) {
         if (cfg[key] !== undefined) config[key] = cfg[key];
      }
      // Sound carrier: passed through untouched here; the
      // limited route reduces it to the sound globals before
      // anything is merged or stored.
      if (cfg.notificationPrefs !== undefined) {
         config.notificationPrefs = cfg.notificationPrefs;
      }
   }
   return { data, config };
}

/**
 * Overlay a limited config subset onto the stored customConfig.
 * Every key outside the subset is preserved exactly. (The
 * notificationPrefs carrier never reaches this function — the
 * limited route extracts the sound globals from it and applies
 * them separately, so the rest of notificationPrefs is
 * preserved by the same guarantee.)
 */
export function mergeLimitedConfig(
   current: unknown,
   subset: Record<string, unknown>,
): Record<string, unknown> {
   const base = isPlainObject(current) ? current : {};
   return { ...base, ...subset };
}
