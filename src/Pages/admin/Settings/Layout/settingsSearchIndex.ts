/**
 * Settings search index (Phase A, 2026-12-05).
 *
 * A static index of the REAL settings that exist across the
 * Settings tabs — every entry points at a tab and at the exact
 * text its label renders with, so selecting a result can switch
 * to the tab and highlight the field. Only settings with a real
 * control in the UI are listed; nothing speculative.
 *
 * `target` is the exact rendered text used for the highlight
 * lookup when it differs from the display `label`.
 */
export interface SettingsSearchEntry {
   tab: string;
   tabLabel: string;
   label: string;
   hint?: string;
   target?: string;
}

const E = (
   tab: string,
   tabLabel: string,
   label: string,
   hint?: string,
   target?: string,
): SettingsSearchEntry => ({ tab, tabLabel, label, hint, target });

export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
   // General Store
   E("general", "General Store", "Store Name", "Business name shown across the app and documents"),
   E("general", "General Store", "Store Tagline / Slogan"),
   E("general", "General Store", "Store Email", "Contact email address"),
   E("general", "General Store", "Store Phone / Hotline"),
   E("general", "General Store", "Business Address"),
   E("general", "General Store", "Store Logo", "Upload or replace the store logo"),
   E("general", "General Store", "Default Currency", "Default BDT"),
   E("general", "General Store", "Currency Symbol"),
   E("general", "General Store", "System Timezone"),
   E("general", "General Store", "Language"),

   // Sales & POS
   E("pos", "Sales & POS", "Default Tax / VAT Rate (%)"),
   E("pos", "Sales & POS", "Default Discount Rate (%)"),
   E("pos", "Sales & POS", "Invoice Number Prefix"),
   E("pos", "Sales & POS", "Default Order Status", "Status new orders start with"),
   E("pos", "Sales & POS", "Payment Methods", "Enable, reorder and configure payment methods"),
   E("pos", "Sales & POS", "Order Display & Sorting"),
   E("pos", "Sales & POS", "Status Order", "Order status sequence and visibility"),
   E("pos", "Sales & POS", "Order List — Columns", "Choose which columns the orders table shows", "Order List — Columns"),

   // Products & Stock
   E("products", "Products & Stock", "Default Warehouse"),
   E("products", "Products & Stock", "Decrease Stock On", "Order status that deducts stock"),
   E("products", "Products & Stock", "Default Low Stock Threshold", "Low stock alert level"),
   E("products", "Products & Stock", "Allow ordering out-of-stock products"),
   E("products", "Products & Stock", "Out Of Stock can Submit Courier"),
   E("products", "Products & Stock", "Variation Select on Order"),

   // Purchases & Expenses
   E("expenses", "Purchases & Expenses", "Default Expense Category"),

   // Invoice & Printing
   E("invoices", "Invoice & Printing", "Invoice Accent Color", "Custom invoice color"),
   E("invoices", "Invoice & Printing", "Invoice Header Subtitle"),
   E("invoices", "Invoice & Printing", "Closing Thank-You Note", "Invoice footer note"),
   E("invoices", "Invoice & Printing", "Warranty Terms & Conditions", "Terms printed on invoices"),

   // Users & Permissions
   E("permissions", "Users & Permissions", "Roles & Permissions", "Role overview — full management lives on the Roles page", "Users & Security Permissions"),

   // Entity ID Formats
   E("prefixes", "Entity ID Formats", "Sales Orders", "Order ID prefix", "Sales Orders"),
   E("prefixes", "Entity ID Formats", "Customers", "Customer ID prefix", "Customers"),
   E("prefixes", "Entity ID Formats", "Employees / Users", "Employee ID prefix", "Employees / Users"),
   E("prefixes", "Entity ID Formats", "Products & Catalog", "Product ID prefix", "Products & Catalog"),
   E("prefixes", "Entity ID Formats", "Purchase Orders", "Purchase ID prefix", "Purchase Orders"),
   E("prefixes", "Entity ID Formats", "Suppliers & Vendors", "Supplier ID prefix", "Suppliers & Vendors"),
   E("prefixes", "Entity ID Formats", "Warehouses", "Warehouse ID prefix", "Warehouses"),

   // Appearance & Theme
   E("appearance", "Appearance & Theme", "Theme Preferences", "Light, dark or system theme"),
   E("appearance", "Appearance & Theme", "Font", "Application font family"),
   E("appearance", "Appearance & Theme", "Layout", "Full width or boxed layout"),

   // Courier
   E("courier", "Courier", "Default Courier", "Courier name pre-filled when assigning orders"),
   E("courier", "Courier", "Default Courier Status"),
   E("courier", "Courier", "API Configuration", "Steadfast and Pathao connection status"),
   E("courier", "Courier", "Tracking & Status"),
   E("courier", "Courier", "Advanced Configuration"),

   // Notifications & System
   E("system", "Notifications & System", "Default Notification Sound", "Sound for non-chat notifications"),
   E("chat", "Chat", "Message Notification Sound", "Sound for chat messages"),
   E("system", "Notifications & System", "Quiet Hours", "Mute sounds and browser alerts on a schedule"),
   E("system", "Notifications & System", "Notification Categories", "Per-event toast and sound preferences"),
   E("system", "Notifications & System", "Notification Retention Period", "How long read notifications are kept"),
   E("system", "Notifications & System", "Notification Behavior", "Duplicate prevention, priority and grouping"),
   E("system", "Notifications & System", "Factory Reset", "Restore factory default configuration", "Factory Reset Settings"),

   // Chat
   E("chat", "Chat", "Enter to Send", "Send chat messages with the Enter key"),
   E("chat", "Chat", "Show Send Button", "Show or hide the send button in the chat composer"),
   E("chat", "Chat", "Conversation Sorting", "Order the conversation list by latest, unread or name"),
   E("chat", "Chat", "Remember Last Opened Conversation", "Reopen the last conversation on the Chat page"),
   E("chat", "Chat", "Preserve Unsent Drafts", "Keep unsent chat drafts per conversation"),
   E("chat", "Chat", "Compact Layout", "Tighter message spacing in chat"),
   E("chat", "Chat", "Show Timestamps", "Show the time above chat messages"),
   E("chat", "Chat", "Show Avatars in Messages", "Sender avatars beside incoming messages"),
   E("chat", "Chat", "Chat Sounds", "Sound when a new chat message arrives"),
   E("chat", "Chat", "Chat Toast Notifications", "Pop-up when a new chat message arrives"),
   E("chat", "Chat", "Quick Replies", "Saved messages to insert from the composer"),
   E("chat", "Chat", "Automation", "Configure which POS automations each chat group can use", "Automation"),
   E("security", "Security", "Two-Factor Authentication", "Authenticator app codes and recovery codes for your account", "Two-Factor Authentication"),
   E("security", "Security", "Recovery Codes", "Regenerate the one-time codes that back up two-factor authentication", "Two-Factor Authentication"),
   E("security", "Security", "Log Out All Devices", "End every session for your account", "Log Out All Devices"),
   E("security", "Security", "Sign-in Activity", "Successful and failed sign-ins in Audit Logs", "Sign-in Activity"),
   E("security", "Security", "Failed Sign-in Threshold", "Failed attempts for one account that alert administrators", "Failed Sign-in Threshold"),
   E("security", "Security", "Alert Window (minutes)", "How far back failed attempts are counted", "Alert Window (minutes)"),

   // Profile (self-service — every authenticated role). Static
   // text only: the index never carries personal data (no name,
   // no email) — entries describe the controls, not the user.
   // Profile is the single canonical place for changing one's
   // own password (the form was removed from Security), so the
   // Change Password entry points here for every role.
   E("profile", "Profile", "Profile Picture", "Update your profile photo", "Profile Picture"),
   E("profile", "Profile", "Change Password", "Update the password for your account", "Change Password"),
];

/**
 * Limited Settings: the search index for users WITHOUT the
 * settings permission. It is the full index filtered to the five
 * limited sections (Sales & POS, Appearance & Theme,
 * Notifications & System, Chat, Profile), minus the entries for
 * controls that are restricted or absent in limited mode (the
 * Pricing & Fees fields, Payment Methods, Factory Reset), plus
 * the limited-only entries below. Restricted settings never
 * appear in a limited user's search results. Used by the Layout
 * only in limited mode; the full index above is unchanged.
 */
const LIMITED_SEARCH_TABS: ReadonlySet<string> = new Set([
   "pos",
   "appearance",
   "system",
   "chat",
]);
const LIMITED_SEARCH_EXCLUDED_LABELS: ReadonlySet<string> = new Set([
   "Default Tax / VAT Rate (%)",
   "Default Discount Rate (%)",
   "Invoice Number Prefix",
   "Payment Methods",
   "Factory Reset",
   // Automation configuration requires the settings permission —
   // the section never renders in limited mode (Phase B).
   "Automation",
   // Message Notification Sound is NOT excluded: the control
   // lives in Chat Settings (a limited-accessible section) and
   // every authenticated role may change it (2026-12-06).
]);

export const LIMITED_SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
   ...SETTINGS_SEARCH_INDEX.filter(
      (entry) =>
         LIMITED_SEARCH_TABS.has(entry.tab) &&
         !LIMITED_SEARCH_EXCLUDED_LABELS.has(entry.label),
   ),
   E("pos", "Sales & POS", "Strict Stock Validation", "Prevent checkout when inventory is insufficient", "Strict Stock Validation"),
   E("profile", "Profile", "Profile Picture", "Update your profile photo", "Profile Picture"),
   E("profile", "Profile", "Change Password", "Update the password for your account", "Change Password"),
];

/**
 * Case-insensitive substring search over label, hint and tab
 * label. Label matches rank above hint/tab matches, and
 * prefix matches above mid-word matches. Returns at most
 * `limit` entries; an empty query returns none.
 */
export function searchSettings(
   query: string,
   limit = 8,
   entries: SettingsSearchEntry[] = SETTINGS_SEARCH_INDEX,
): SettingsSearchEntry[] {
   const q = query.trim().toLowerCase();
   if (!q) return [];
   const scored: { entry: SettingsSearchEntry; score: number }[] = [];
   for (const entry of entries) {
      const label = entry.label.toLowerCase();
      const hint = (entry.hint || "").toLowerCase();
      const tab = entry.tabLabel.toLowerCase();
      let score = -1;
      if (label.startsWith(q)) score = 0;
      else if (label.includes(q)) score = 1;
      else if (hint.includes(q)) score = 2;
      else if (tab.includes(q)) score = 3;
      if (score >= 0) scored.push({ entry, score });
   }
   scored.sort((a, b) => a.score - b.score);
   return scored.slice(0, limit).map((s) => s.entry);
}
