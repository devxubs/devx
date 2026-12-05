// Basic Business Settings — the field whitelist behind role-based
// Settings access.
//
// Users WITHOUT the general settings permission may still maintain
// the non-sensitive business basics (identity, currency display,
// invoice/receipt presentation, per-device appearance). This module
// is the single source of truth for WHICH fields those are:
//
//   - PUT /api/settings/basic enforces the whitelist server-side
//     (any other key in the body is rejected with 403) and merges
//     the config subset into the stored customConfig, so restricted
//     keys are preserved untouched.
//   - The Basic Settings tab builds its form from the same lists.
//
// Everything not listed here stays behind the settings permission
// on PUT /api/settings — tax, delivery charges, payment methods,
// prefixes, notification/security/courier/system configuration.
// Pure and client-safe: no server imports.

/** StoreSetting columns a basic user may write. */
export const BASIC_SETTING_COLUMNS = [
   "storeName",
   "tagline",
   "logoUrl",
   "email",
   "phone",
   "address",
   "currency",
   "currencySymbol",
   "invoiceHeader",
   "invoiceFooter",
] as const;

/** customConfig keys a basic user may write (invoice / receipt
 *  presentation only — the same keys the settings GET already
 *  exposes to every staff role for the print renderers). */
export const BASIC_CONFIG_KEYS = [
   "invoiceTemplateId",
   "accentColor",
   "termsText",
   "customInvoiceTemplates",
   "showLogoOnReceipt",
   "showBarcodeOnReceipt",
   "showCustomerOnReceipt",
   "showCashierOnReceipt",
   "showCourierOnReceipt",
   "showTermsOnReceipt",
   "showSkuColumn",
   "showSignatureBox",
] as const;

/** The BASIC_CONFIG_KEYS that are boolean toggles (coerced with
 *  Boolean(...) on write, mirroring the main PUT's column handling). */
export const BASIC_CONFIG_TOGGLES: ReadonlySet<string> = new Set([
   "showLogoOnReceipt",
   "showBarcodeOnReceipt",
   "showCustomerOnReceipt",
   "showCashierOnReceipt",
   "showCourierOnReceipt",
   "showTermsOnReceipt",
   "showSkuColumn",
   "showSignatureBox",
]);

/** Currency → symbol auto-mapping, mirroring PUT /api/settings:
 *  when the currency changes without an explicit symbol, the
 *  mapped symbol is stored. */
export const CURRENCY_SYMBOL_MAP: Record<string, string> = {
   BDT: "৳",
   USD: "$",
   EUR: "€",
   GBP: "£",
   INR: "₹",
   JPY: "¥",
   CAD: "C$",
   AUD: "A$",
};

const COLUMN_SET: ReadonlySet<string> = new Set(BASIC_SETTING_COLUMNS);
const CONFIG_SET: ReadonlySet<string> = new Set(BASIC_CONFIG_KEYS);

function isPlainObject(value: unknown): value is Record<string, unknown> {
   return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Every key in a basic-settings request body that is NOT part of
 * the basic whitelist — top-level keys outside BASIC_SETTING_COLUMNS
 * and customConfig keys outside BASIC_CONFIG_KEYS (reported as
 * "customConfig.<key>"). An empty result means the body is a pure
 * basic write. A non-object body reports ["<body>"].
 */
export function findRestrictedBasicKeys(body: unknown): string[] {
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
            if (!CONFIG_SET.has(key)) restricted.push(`customConfig.${key}`);
         }
      }
   }
   return restricted;
}

/**
 * Split a (restricted-key-free) body into the column writes and the
 * customConfig subset. Presence-based: only keys actually present
 * in the body are picked, so a partial basic save never rewrites
 * fields the user did not touch.
 */
export function pickBasicSettings(body: unknown): {
   data: Record<string, unknown>;
   config: Record<string, unknown>;
} {
   const data: Record<string, unknown> = {};
   const config: Record<string, unknown> = {};
   if (!isPlainObject(body)) return { data, config };
   for (const key of BASIC_SETTING_COLUMNS) {
      if (body[key] !== undefined) data[key] = body[key];
   }
   const cfg = body.customConfig;
   if (isPlainObject(cfg)) {
      for (const key of BASIC_CONFIG_KEYS) {
         if (cfg[key] !== undefined) config[key] = cfg[key];
      }
   }
   return { data, config };
}

/**
 * Overlay a basic config subset onto the stored customConfig.
 * Every non-basic key in the stored config is preserved exactly —
 * a basic save can never create, modify or delete restricted
 * configuration.
 */
export function mergeBasicConfig(
   current: unknown,
   subset: Record<string, unknown>,
): Record<string, unknown> {
   const base = isPlainObject(current) ? current : {};
   return { ...base, ...subset };
}
