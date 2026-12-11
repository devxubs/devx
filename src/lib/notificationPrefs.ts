/**
 * Cleanup Phase 3 — Notification & Toast Preferences.
 *
 * Stored business-wide in customConfig.notificationPrefs (the
 * owner configures the shop's terminals once; every role's
 * client reads the same values through the settings context —
 * the key is on the staff GET allowlist for exactly that
 * reason).
 *
 * Event rows cover the notification producers that ACTUALLY
 * exist in this codebase — nothing else is offered as live:
 * the stock engine (low stock / out of stock), chat messages,
 * order creation and order status transitions, and the
 * create endpoints for customers, purchases, expenses and
 * products, plus the manual notifications API as the system
 * bucket. The full 32-event registry (with per-event
 * availability and reasons) lives further down this file.
 * (Originally the rows were only "Inventory" / "Chat" /
 * "default"; stored prefs under those legacy keys migrate
 * onto the registry events — see LEGACY_CATEGORY_ALIASES.)
 *
 * Sounds are synthesized with the Web Audio API — the repo has
 * no audio assets (public/audio holds videos), and a POS must
 * work offline without new dependencies. Playback is
 * best-effort: browsers may keep the AudioContext suspended
 * until the user has interacted with the page, in which case a
 * poll-triggered sound silently does not play (the toast and
 * the drawer still deliver the notification).
 *
 * Notification Management extension (2026-12-04): `globals`
 * adds the store-wide delivery controls — a master delivery
 * switch, a global sound gate, the browser-notification
 * channel flag, quiet hours (suppresses sound + browser
 * alerts), and a read-notification retention period. All of
 * them govern DELIVERY/presentation only, consistent with the
 * per-event prefs: notification creation (stock engine, chat)
 * and the centre's records are never gated by them. There is
 * still no email/SMS/WhatsApp provider in this project, so no
 * preference pretends those channels exist.
 */

export const NOTIFICATION_PREFS_KEY = "notificationPrefs";

export interface NotificationEventPref {
   toast: boolean;
   sound: boolean;
   soundId: string;
   /** Retained for storage compatibility. Per-event browser
    * switches were removed from the Categories UI (2026-12-05);
    * browser delivery is controlled solely by
    * globals.browserEnabled, so this stored value is preserved
    * but no longer consulted at delivery time. */
   browser: boolean;
}

export type ToastPosition =
   | "top-right"
   | "top-left"
   | "bottom-right"
   | "bottom-left"
   | "bottom-center"
   | "top-center";

export interface ToastConfig {
   position: ToastPosition;
   /** null = stays until dismissed. */
   durationMs: number | null;
   style: "standard" | "filled" | "outlined";
   showClose: boolean;
   clickawayDismiss: boolean;
}

export interface NotificationGlobals {
   /** Master delivery switch. When off, no toasts, sounds or
    * browser alerts are delivered — notifications are still
    * recorded and remain in the notification centre (the same
    * presentation-only principle as the per-event toast prefs). */
   enabled: boolean;
   /** Global toast gate, applied on top of the master switch and
    * the per-event toast prefs (Global Preferences upgrade,
    * 2026-12-05). */
   toastEnabled: boolean;
   /** Global sound gate, applied on top of per-event sound prefs. */
   soundEnabled: boolean;
   /** The one sound played for every event except chat messages
    * (sound simplification, 2026-12-05). Per-event soundId values
    * from the earlier per-event selectors may still exist in
    * stored prefs; they are preserved but no longer used for
    * delivery. */
   defaultSoundId: string;
   /** The sound played exclusively for New Chat Message
    * notifications. */
   messageSoundId: string;
   /** Browser (desktop) notifications via the Notification API.
    * Delivery additionally requires the browser's own permission
    * grant; this flag alone never shows the channel as working. */
   browserEnabled: boolean;
   quietHours: {
      enabled: boolean;
      /** "HH:MM" 24-hour local time. May wrap past midnight. */
      start: string;
      end: string;
   };
   /** Read notifications older than this are deleted automatically
    * (enforced opportunistically by the notifications API).
    * null = keep forever. */
   retentionDays: number | null;
}

export interface NotificationPrefs {
   events: Record<string, NotificationEventPref>;
   toast: ToastConfig;
   globals: NotificationGlobals;
}

export const DEFAULT_GLOBALS: NotificationGlobals = {
   enabled: true,
   toastEnabled: true,
   soundEnabled: true,
   defaultSoundId: "chime",
   messageSoundId: "pop",
   browserEnabled: false,
   quietHours: { enabled: false, start: "22:00", end: "07:00" },
   retentionDays: null,
};

export const RETENTION_OPTIONS: { value: number | null; name: string }[] = [
   { value: null, name: "Keep forever" },
   { value: 30, name: "30 days" },
   { value: 60, name: "60 days" },
   { value: 90, name: "90 days" },
   { value: 180, name: "180 days" },
];

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTimeString(value: unknown): boolean {
   return typeof value === "string" && TIME_PATTERN.test(value);
}

/** True when `now` falls inside the quiet-hours window. Windows
 * may wrap past midnight (22:00 → 07:00). Equal start/end means
 * the window is empty (never quiet). */
export function isWithinQuietHours(
   quietHours: NotificationGlobals["quietHours"],
   now: Date,
): boolean {
   if (!quietHours.enabled) return false;
   if (!isValidTimeString(quietHours.start) || !isValidTimeString(quietHours.end)) {
      return false;
   }
   if (quietHours.start === quietHours.end) return false;
   const minutes = now.getHours() * 60 + now.getMinutes();
   const [sh, sm] = quietHours.start.split(":").map(Number);
   const [eh, em] = quietHours.end.split(":").map(Number);
   const start = sh * 60 + sm;
   const end = eh * 60 + em;
   if (start < end) return minutes >= start && minutes < end;
   return minutes >= start || minutes < end;
}

/**
 * Fire a browser/desktop notification through the Notification
 * API. Best-effort and silent on any failure: no permission, no
 * API (insecure context / unsupported browser) or a constructor
 * throw simply results in no popup — the in-app toast and the
 * drawer remain the reliable channels.
 */
export function fireBrowserNotification(title: string, body: string): void {
   if (typeof window === "undefined") return;
   try {
      if (!("Notification" in window)) return;
      if (window.Notification.permission !== "granted") return;
      new window.Notification(title, { body });
   } catch {
      // Decorative channel — never break delivery.
   }
}

// ── Browser permission state (settings UX) ──────────────────
//
// The permission UX distinguishes five states because each one
// needs different guidance. The Notification API only exists in
// secure contexts (HTTPS, or localhost which browsers treat as
// secure): on a plain-HTTP LAN address — common for a POS on
// shop Wi-Fi — the API is absent entirely, which must not be
// reported as a generic "unsupported browser".

export type BrowserPermissionState =
   | "granted"
   | "denied"
   | "default"
   | "unsupported"
   | "insecure";

/** Pure derivation from the three environment facts, so the
 * precedence (insecure → unsupported → the API's own value) is
 * testable without a browser. */
export function deriveBrowserPermissionState(env: {
   isSecureContext: boolean;
   hasNotificationApi: boolean;
   permission: NotificationPermission | null;
}): BrowserPermissionState {
   if (!env.isSecureContext) return "insecure";
   if (!env.hasNotificationApi || env.permission === null) return "unsupported";
   return env.permission;
}

export const BROWSER_PERMISSION_META: Record<
   BrowserPermissionState,
   { label: string; helper: string }
> = {
   default: {
      label: "Not Requested",
      helper:
         "The browser has not been asked yet. Use the button below and choose Allow in the browser prompt.",
   },
   granted: {
      label: "Permission Granted",
      helper:
         "This browser allows DevX POS to show desktop notifications when the tab is in the background.",
   },
   denied: {
      label: "Permission Denied",
      helper:
         "Notifications are blocked for this site. The browser will not show the prompt again, so they must be allowed manually in the browser's site settings.",
   },
   unsupported: {
      label: "Browser Not Supported",
      helper:
         "This browser does not support desktop notifications. In-app pop-ups and the notification centre still work.",
   },
   insecure: {
      label: "Insecure Context (HTTPS Required)",
      helper:
         "Desktop notifications only work on secure pages. Open DevX POS through https:// or localhost to enable them — a plain http:// address on the local network cannot use them.",
   },
};

// ── Event registry (Global Preferences upgrade, 2026-12-05) ──
//
// Every notification event the settings UI offers, grouped for
// display. `available` is TRUE only when a real producer exists
// in the codebase today; unavailable events render disabled in
// Settings with their reason, and no code path generates them.
// Producers write the event KEY as the notification's category
// (legacy producers still write "Inventory" / "Chat" / "System"
// — see LEGACY_CATEGORY_ALIASES). Delivery resolution lives in
// eventPrefForCategory below.

export interface NotificationEventDef {
   key: string;
   label: string;
   desc: string;
   group: string;
   available: boolean;
   unavailableReason?: string;
   defaultSoundId: string;
   /** New-event opt-in: toast/sound/browser all default OFF
    * until staff explicitly enable them (courier events). */
   defaultOff?: boolean;
}

export const NOTIFICATION_EVENT_GROUPS = [
   "Sales & Orders",
   "Inventory & Products",
   "Finance & Balance",
   "Purchases & Suppliers",
   "Customers & Employees",
   "Chat & Communication",
   "Courier",
   "System",
   "Security",
] as const;

export const NOTIFICATION_EVENTS: NotificationEventDef[] = [
   // Sales & Orders — producers: POST /api/orders and the order
   // status transitions in PUT /api/orders/[id].
   { key: "order.created", label: "New Order", desc: "Notify when a new sales order is created.", group: "Sales & Orders", available: true, defaultSoundId: "chime" },
   { key: "order.confirmed", label: "Order Confirmed", desc: "Notify when an order moves to Confirmed.", group: "Sales & Orders", available: true, defaultSoundId: "chime" },
   { key: "order.processing", label: "Order Processing", desc: "Notify when an order moves to Processing.", group: "Sales & Orders", available: true, defaultSoundId: "ding" },
   { key: "order.shipped", label: "Order Shipped", desc: "Notify when an order moves to Shipped.", group: "Sales & Orders", available: true, defaultSoundId: "ding" },
   { key: "order.delivered", label: "Order Delivered", desc: "Notify when an order is delivered.", group: "Sales & Orders", available: true, defaultSoundId: "success" },
   { key: "order.cancelled", label: "Order Cancelled", desc: "Notify when an order is cancelled.", group: "Sales & Orders", available: true, defaultSoundId: "alert" },
   { key: "order.payment_received", label: "Order Payment Received", desc: "Notify when a payment is recorded against an order.", group: "Sales & Orders", available: false, unavailableReason: "Payments are recorded inside the order create/update flows — there is no separate, deduplicated payment event to attach to.", defaultSoundId: "ding" },
   { key: "order.payment_failed", label: "Order Payment Failed", desc: "Notify when an order payment fails.", group: "Sales & Orders", available: false, unavailableReason: "DevX POS records cash and mobile-wallet payments manually — there is no payment gateway that can fail.", defaultSoundId: "alert" },
   // Inventory & Products — producers: the stock engine
   // (src/lib/stock.ts) and POST /api/products.
   { key: "inventory.low_stock", label: "Low Stock Warning", desc: "Notify when product stock drops below its configured threshold.", group: "Inventory & Products", available: true, defaultSoundId: "alert" },
   { key: "inventory.out_of_stock", label: "Out of Stock", desc: "Notify when a product's stock reaches zero.", group: "Inventory & Products", available: true, defaultSoundId: "alarm" },
   { key: "inventory.restocked", label: "Stock Restocked", desc: "Notify when a product is restocked.", group: "Inventory & Products", available: false, unavailableReason: "Stock increases arrive through purchases, adjustments, returns and un-cancellations — there is no single restock event.", defaultSoundId: "success" },
   { key: "product.added", label: "Product Added", desc: "Notify when a new product is created.", group: "Inventory & Products", available: true, defaultSoundId: "pop" },
   { key: "product.updated", label: "Product Updated", desc: "Notify when a product is edited.", group: "Inventory & Products", available: false, unavailableReason: "Would fire on every minor edit — there is no meaningful-change detection to keep it useful.", defaultSoundId: "pop" },
   // Finance & Balance — producer: POST /api/expenses. No cash
   // or bank balance thresholds exist anywhere in the project.
   { key: "finance.low_cash_balance", label: "Low Cash Balance", desc: "Notify when the cash balance falls below a threshold.", group: "Finance & Balance", available: false, unavailableReason: "No cash-balance threshold exists in DevX POS — there is nothing to monitor against.", defaultSoundId: "alarm" },
   { key: "finance.low_bank_balance", label: "Low Bank Balance", desc: "Notify when a bank balance falls below a threshold.", group: "Finance & Balance", available: false, unavailableReason: "DevX POS does not track bank balances or thresholds.", defaultSoundId: "alarm" },
   { key: "finance.expense_created", label: "Expense Created", desc: "Notify when a new expense is recorded.", group: "Finance & Balance", available: true, defaultSoundId: "beep" },
   { key: "finance.payment_received", label: "Payment Received", desc: "Notify when a payment is received.", group: "Finance & Balance", available: false, unavailableReason: "No standalone payment-recording event exists outside the order flows.", defaultSoundId: "ding" },
   { key: "finance.payment_due", label: "Payment Due", desc: "Notify when a payment becomes due.", group: "Finance & Balance", available: false, unavailableReason: "There is no due-date reminder scheduler in the project.", defaultSoundId: "alert" },
   { key: "finance.payment_overdue", label: "Payment Overdue", desc: "Notify when a payment passes its due date.", group: "Finance & Balance", available: false, unavailableReason: "There is no due-date reminder scheduler in the project.", defaultSoundId: "urgent" },
   // Purchases & Suppliers — producer: POST /api/purchases.
   { key: "purchase.created", label: "New Purchase", desc: "Notify when a new purchase is created.", group: "Purchases & Suppliers", available: true, defaultSoundId: "chime" },
   { key: "purchase.updated", label: "Purchase Updated", desc: "Notify when a purchase is edited.", group: "Purchases & Suppliers", available: false, unavailableReason: "Would fire on every minor edit — no meaningful-change detection exists.", defaultSoundId: "pop" },
   { key: "purchase.completed", label: "Purchase Completed", desc: "Notify when a purchase is completed.", group: "Purchases & Suppliers", available: false, unavailableReason: "Completion is recorded through stock receiving — no single verified completion transition exists to attach to.", defaultSoundId: "success" },
   { key: "supplier.payment_due", label: "Supplier Payment Due", desc: "Notify when a supplier payment becomes due.", group: "Purchases & Suppliers", available: false, unavailableReason: "There is no due-date reminder scheduler in the project.", defaultSoundId: "alert" },
   { key: "supplier.payment_completed", label: "Supplier Payment Completed", desc: "Notify when a supplier payment is completed.", group: "Purchases & Suppliers", available: false, unavailableReason: "No verified supplier-payment completion hook exists.", defaultSoundId: "success" },
   // Customers & Employees — producer: POST /api/customers.
   // There is no employee create endpoint (staff accounts are
   // managed under Users by an administrator).
   { key: "customer.created", label: "New Customer", desc: "Notify when a new customer is added.", group: "Customers & Employees", available: true, defaultSoundId: "pop" },
   { key: "customer.updated", label: "Customer Updated", desc: "Notify when a customer record is edited.", group: "Customers & Employees", available: false, unavailableReason: "Would fire on every minor edit — no meaningful-change detection exists.", defaultSoundId: "pop" },
   { key: "employee.created", label: "New Employee", desc: "Notify when a new employee is added.", group: "Customers & Employees", available: false, unavailableReason: "There is no employee creation flow — staff accounts are created under Users.", defaultSoundId: "pop" },
   { key: "employee.status_changed", label: "Employee Status Changed", desc: "Notify when an employee's status changes.", group: "Customers & Employees", available: false, unavailableReason: "There is no employee status flow to attach to.", defaultSoundId: "alert" },
   // Chat & Communication — producer: POST /api/chat/messages.
   { key: "chat.new_message", label: "New Chat Message", desc: "Notify when a new message arrives in a team conversation.", group: "Chat & Communication", available: true, defaultSoundId: "pop" },
   { key: "chat.mention", label: "New Mention", desc: "Notify when someone mentions you in chat.", group: "Chat & Communication", available: false, unavailableReason: "The chat system has no mentions feature.", defaultSoundId: "ding" },
   // Courier (Deferred Batch 2) — producers: booking outcomes
   // and persisted shipment transitions in
   // src/lib/courier/booking.ts, connection-test failures in
   // the test-connection route. Broadcast to all staff;
   // preferences default OFF (opt-in).
   { key: "courier.booked", label: "Courier Booking Confirmed", desc: "Notify when a courier booking is confirmed by the provider.", group: "Courier", available: true, defaultSoundId: "success", defaultOff: true },
   { key: "courier.booking_failed", label: "Courier Booking Failed", desc: "Notify when a courier booking is definitively rejected.", group: "Courier", available: true, defaultSoundId: "alert", defaultOff: true },
   { key: "courier.booking_ambiguous", label: "Courier Booking Needs Reconciliation", desc: "Notify when a booking outcome is ambiguous and locked for reconciliation.", group: "Courier", available: true, defaultSoundId: "alert", defaultOff: true },
   { key: "courier.delivered", label: "Shipment Delivered", desc: "Notify when courier tracking confirms delivery.", group: "Courier", available: true, defaultSoundId: "success", defaultOff: true },
   { key: "courier.returned", label: "Shipment Returned", desc: "Notify when a shipment is confirmed returned.", group: "Courier", available: true, defaultSoundId: "alert", defaultOff: true },
   { key: "courier.cancelled", label: "Shipment Cancelled", desc: "Notify when a shipment is confirmed cancelled.", group: "Courier", available: true, defaultSoundId: "alert", defaultOff: true },
   { key: "courier.exception", label: "Shipment Exception", desc: "Notify when courier tracking reports an exception.", group: "Courier", available: true, defaultSoundId: "urgent", defaultOff: true },
   { key: "courier.connection_failed", label: "Courier Connection Test Failed", desc: "Notify when a provider connection test newly fails.", group: "Courier", available: true, defaultSoundId: "alert", defaultOff: true },
   // System — producer: the notifications API (manual/admin
   // creation) and the fallback bucket for any other category.
   { key: "system.alerts", label: "System Alerts", desc: "General system notifications, including ones created through the notifications API.", group: "System", available: true, defaultSoundId: "chime" },
   { key: "system.warnings", label: "Important System Warnings", desc: "Notify for important system warnings.", group: "System", available: false, unavailableReason: "Warnings are a severity on other events, not a separate event source.", defaultSoundId: "urgent" },
   // Security (Phase C4) — producers: POST /api/auth/change-password
   // and the admin password reset in PUT /api/users/[id] (owner
   // notification), and the login route's LOGIN_FAILED audit
   // threshold (administrator alert). Recipients are targeted
   // (the account owner / the administrators), never broadcast.
   { key: "security.password_changed", label: "Password Changed", desc: "Notify the account owner when their password is changed.", group: "Security", available: true, defaultSoundId: "chime" },
   { key: "security.failed_logins", label: "Repeated Failed Sign-ins", desc: "Notify administrators when one account hits the failed sign-in threshold.", group: "Security", available: true, defaultSoundId: "alert" },
   { key: "security.two_factor_reset", label: "Two-Factor Authentication Reset", desc: "Notify the account owner when an administrator resets their two-factor authentication.", group: "Security", available: true, defaultSoundId: "alert" },
];

export const NOTIFICATION_EVENT_KEYS = NOTIFICATION_EVENTS.map((e) => e.key);

/** Category strings written by producers that predate the event
 * registry, mapped to their registry event. */
export const LEGACY_CATEGORY_ALIASES: Record<string, string> = {
   Inventory: "inventory.low_stock",
   Chat: "chat.new_message",
   System: "system.alerts",
   default: "system.alerts",
};

/** The registry definition for a stored category string, if any. */
export function eventDefForCategory(
   category: unknown,
): NotificationEventDef | null {
   if (typeof category !== "string") return null;
   const key = LEGACY_CATEGORY_ALIASES[category] ?? category;
   return NOTIFICATION_EVENTS.find((e) => e.key === key) ?? null;
}

export const KNOWN_EVENT_KEYS = NOTIFICATION_EVENT_KEYS;

export const DEFAULT_EVENT_PREF: NotificationEventPref = {
   toast: true,
   sound: false,
   soundId: "chime",
   browser: false,
};

export const DEFAULT_TOAST_CONFIG: ToastConfig = {
   position: "bottom-right",
   durationMs: 4000,
   style: "standard",
   showClose: true,
   clickawayDismiss: true,
};

export const TOAST_POSITION_OPTIONS: { key: ToastPosition; name: string }[] = [
   { key: "top-right", name: "Top Right" },
   { key: "top-left", name: "Top Left" },
   { key: "bottom-right", name: "Bottom Right" },
   { key: "bottom-left", name: "Bottom Left" },
   { key: "bottom-center", name: "Bottom Center" },
   { key: "top-center", name: "Top Center" },
];

export const TOAST_DURATION_OPTIONS: { value: number | null; name: string }[] = [
   { value: 2000, name: "2 seconds" },
   { value: 3000, name: "3 seconds" },
   { value: 4000, name: "4 seconds" },
   { value: 6000, name: "6 seconds" },
   { value: 8000, name: "8 seconds" },
   { value: null, name: "Until dismissed" },
];

// ── Sounds (Web Audio synthesis) ────────────────────────────

export const NOTIFICATION_SOUNDS: { id: string; name: string }[] = [
   { id: "none", name: "No Sound" },
   { id: "chime", name: "Chime" },
   { id: "ding", name: "Ding" },
   { id: "beep", name: "Beep" },
   { id: "pop", name: "Pop" },
   { id: "success", name: "Success" },
   { id: "alert", name: "Alert" },
   { id: "alarm", name: "Alarm" },
   { id: "urgent", name: "Urgent" },
];

const SOUND_IDS = new Set(NOTIFICATION_SOUNDS.map((s) => s.id));

export function isKnownSoundId(id: unknown): boolean {
   return typeof id === "string" && SOUND_IDS.has(id);
}

let sharedContext: AudioContext | null = null;

function tone(
   ctx: AudioContext,
   freq: number,
   startAt: number,
   duration: number,
   type: OscillatorType,
   peak = 0.15,
   sweepTo?: number,
) {
   const osc = ctx.createOscillator();
   const gain = ctx.createGain();
   osc.type = type;
   osc.frequency.setValueAtTime(freq, startAt);
   if (sweepTo) {
      osc.frequency.exponentialRampToValueAtTime(sweepTo, startAt + duration);
   }
   gain.gain.setValueAtTime(0.0001, startAt);
   gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.015);
   gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
   osc.connect(gain).connect(ctx.destination);
   osc.start(startAt);
   osc.stop(startAt + duration + 0.05);
}

/**
 * Play one of the curated sounds. Never throws; a suspended
 * context (autoplay policy) simply results in silence.
 */
export function playNotificationSound(soundId: string): void {
   if (typeof window === "undefined") return;
   if (!isKnownSoundId(soundId) || soundId === "none") return;
   try {
      const Ctor =
         window.AudioContext ||
         (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
      if (!Ctor) return;
      sharedContext = sharedContext ?? new Ctor();
      const ctx = sharedContext;
      if (ctx.state === "suspended") {
         void ctx.resume().catch(() => {});
         if (ctx.state === "suspended") return;
      }
      const t = ctx.currentTime + 0.02;
      switch (soundId) {
         case "chime":
            tone(ctx, 1318.5, t, 0.18, "sine");
            tone(ctx, 1760, t + 0.12, 0.3, "sine");
            break;
         case "ding":
            tone(ctx, 1567.98, t, 0.5, "sine", 0.15);
            tone(ctx, 3135.96, t, 0.25, "sine", 0.05);
            break;
         case "beep":
            tone(ctx, 880, t, 0.13, "square", 0.08);
            break;
         case "pop":
            tone(ctx, 420, t, 0.1, "sine", 0.18, 940);
            break;
         case "success":
            tone(ctx, 523.25, t, 0.12, "sine");
            tone(ctx, 659.25, t + 0.1, 0.12, "sine");
            tone(ctx, 783.99, t + 0.2, 0.16, "sine");
            tone(ctx, 1046.5, t + 0.3, 0.34, "sine");
            break;
         case "alert":
            tone(ctx, 987.77, t, 0.14, "triangle", 0.16);
            tone(ctx, 987.77, t + 0.22, 0.2, "triangle", 0.16);
            break;
         case "alarm":
            tone(ctx, 659.25, t, 0.16, "sawtooth", 0.06, 987.77);
            tone(ctx, 987.77, t + 0.18, 0.16, "sawtooth", 0.06, 659.25);
            tone(ctx, 659.25, t + 0.36, 0.16, "sawtooth", 0.06, 987.77);
            tone(ctx, 987.77, t + 0.54, 0.22, "sawtooth", 0.06, 659.25);
            break;
         case "urgent":
            tone(ctx, 1174.66, t, 0.09, "square", 0.07);
            tone(ctx, 1174.66, t + 0.13, 0.09, "square", 0.07);
            tone(ctx, 1174.66, t + 0.26, 0.09, "square", 0.07);
            tone(ctx, 1174.66, t + 0.39, 0.16, "square", 0.07);
            break;
      }
   } catch {
      // Audio is decorative — never break notification delivery.
   }
}

// ── Resolution ──────────────────────────────────────────────

function asConfigObject(customConfig: unknown): Record<string, unknown> {
   return customConfig &&
      typeof customConfig === "object" &&
      !Array.isArray(customConfig)
      ? (customConfig as Record<string, unknown>)
      : {};
}

function resolveEventPref(
   raw: unknown,
   defaultSoundId: string = DEFAULT_EVENT_PREF.soundId,
   defaultOff = false,
): NotificationEventPref {
   const e =
      raw && typeof raw === "object" && !Array.isArray(raw)
         ? (raw as Record<string, unknown>)
         : {};
   return {
      toast: typeof e.toast === "boolean" ? e.toast : defaultOff ? false : DEFAULT_EVENT_PREF.toast,
      sound: typeof e.sound === "boolean" ? e.sound : DEFAULT_EVENT_PREF.sound,
      soundId: isKnownSoundId(e.soundId)
         ? (e.soundId as string)
         : defaultSoundId,
      browser:
         typeof e.browser === "boolean" ? e.browser : DEFAULT_EVENT_PREF.browser,
   };
}

function resolveToastConfig(raw: unknown): ToastConfig {
   const t =
      raw && typeof raw === "object" && !Array.isArray(raw)
         ? (raw as Record<string, unknown>)
         : {};
   const position = TOAST_POSITION_OPTIONS.some((o) => o.key === t.position)
      ? (t.position as ToastPosition)
      : DEFAULT_TOAST_CONFIG.position;
   const durationMs =
      t.durationMs === null
         ? null
         : typeof t.durationMs === "number" &&
             t.durationMs >= 1000 &&
             t.durationMs <= 30000
           ? t.durationMs
           : DEFAULT_TOAST_CONFIG.durationMs;
   const style =
      t.style === "filled" || t.style === "outlined" || t.style === "standard"
         ? t.style
         : DEFAULT_TOAST_CONFIG.style;
   return {
      position,
      durationMs,
      style,
      showClose:
         typeof t.showClose === "boolean"
            ? t.showClose
            : DEFAULT_TOAST_CONFIG.showClose,
      clickawayDismiss:
         typeof t.clickawayDismiss === "boolean"
            ? t.clickawayDismiss
            : DEFAULT_TOAST_CONFIG.clickawayDismiss,
   };
}

function resolveGlobals(raw: unknown): NotificationGlobals {
   const g =
      raw && typeof raw === "object" && !Array.isArray(raw)
         ? (raw as Record<string, unknown>)
         : {};
   const qh =
      g.quietHours && typeof g.quietHours === "object" && !Array.isArray(g.quietHours)
         ? (g.quietHours as Record<string, unknown>)
         : {};
   return {
      enabled:
         typeof g.enabled === "boolean" ? g.enabled : DEFAULT_GLOBALS.enabled,
      toastEnabled:
         typeof g.toastEnabled === "boolean"
            ? g.toastEnabled
            : DEFAULT_GLOBALS.toastEnabled,
      soundEnabled:
         typeof g.soundEnabled === "boolean"
            ? g.soundEnabled
            : DEFAULT_GLOBALS.soundEnabled,
      defaultSoundId: isKnownSoundId(g.defaultSoundId)
         ? (g.defaultSoundId as string)
         : DEFAULT_GLOBALS.defaultSoundId,
      messageSoundId: isKnownSoundId(g.messageSoundId)
         ? (g.messageSoundId as string)
         : DEFAULT_GLOBALS.messageSoundId,
      browserEnabled:
         typeof g.browserEnabled === "boolean"
            ? g.browserEnabled
            : DEFAULT_GLOBALS.browserEnabled,
      quietHours: {
         enabled:
            typeof qh.enabled === "boolean"
               ? qh.enabled
               : DEFAULT_GLOBALS.quietHours.enabled,
         start: isValidTimeString(qh.start)
            ? (qh.start as string)
            : DEFAULT_GLOBALS.quietHours.start,
         end: isValidTimeString(qh.end)
            ? (qh.end as string)
            : DEFAULT_GLOBALS.quietHours.end,
      },
      retentionDays:
         g.retentionDays === null
            ? null
            : typeof g.retentionDays === "number" &&
                RETENTION_OPTIONS.some((o) => o.value === g.retentionDays)
              ? g.retentionDays
              : DEFAULT_GLOBALS.retentionDays,
   };
}

/** Complete preferences with defaults filled in. */
export function resolveNotificationPrefs(
   customConfig: unknown,
): NotificationPrefs {
   const raw = asConfigObject(customConfig)[NOTIFICATION_PREFS_KEY];
   const root =
      raw && typeof raw === "object" && !Array.isArray(raw)
         ? (raw as Record<string, unknown>)
         : {};
   const rawEvents =
      root.events &&
      typeof root.events === "object" &&
      !Array.isArray(root.events)
         ? (root.events as Record<string, unknown>)
         : {};
   const events: Record<string, NotificationEventPref> = {};
   for (const def of NOTIFICATION_EVENTS) {
      // Legacy migration: prefs stored under the pre-registry
      // keys ("Inventory" / "Chat" / "default") carry onto their
      // registry events when the new key was never saved.
      let rawEvent = rawEvents[def.key];
      if (rawEvent === undefined) {
         // Several legacy keys can alias one event (both "System"
         // and "default" mean system.alerts) — take the first
         // alias that actually has a stored value.
         for (const legacyKey of Object.keys(LEGACY_CATEGORY_ALIASES)) {
            if (LEGACY_CATEGORY_ALIASES[legacyKey] !== def.key) continue;
            if (rawEvents[legacyKey] !== undefined) {
               rawEvent = rawEvents[legacyKey];
               break;
            }
         }
      }
      events[def.key] = resolveEventPref(rawEvent, def.defaultSoundId, def.defaultOff === true);
   }
   // Preserve any additional stored categories (forward-compat).
   for (const [key, value] of Object.entries(rawEvents)) {
      if (!(key in events)) events[key] = resolveEventPref(value);
   }
   return { events, toast: resolveToastConfig(root.toast), globals: resolveGlobals(root.globals) };
}

/** The effective preference for one notification category.
 * Accepts registry event keys ("order.created") and the legacy
 * category strings ("Inventory", "Chat", "System"); anything
 * unknown falls back to the System Alerts preference. */
export function eventPrefForCategory(
   prefs: NotificationPrefs,
   category: unknown,
): NotificationEventPref {
   if (typeof category === "string") {
      if (prefs.events[category]) return prefs.events[category];
      const alias = LEGACY_CATEGORY_ALIASES[category];
      if (alias && prefs.events[alias]) return prefs.events[alias];
   }
   return prefs.events["system.alerts"] ?? DEFAULT_EVENT_PREF;
}

/** The sound a notification in `category` plays (sound
 * simplification, 2026-12-05): chat messages use the dedicated
 * Message Notification Sound; every other event — including
 * legacy categories and unknown ones — uses the Default
 * Notification Sound. The per-event `sound` pref still decides
 * WHETHER the event makes a sound at all. */
export function soundIdForCategory(
   prefs: NotificationPrefs,
   category: unknown,
): string {
   return eventDefForCategory(category)?.key === "chat.new_message"
      ? prefs.globals.messageSoundId
      : prefs.globals.defaultSoundId;
}

/** MUI anchorOrigin for a toast position key. */
export function toastAnchorOrigin(position: ToastPosition): {
   vertical: "top" | "bottom";
   horizontal: "left" | "center" | "right";
} {
   const [vertical, horizontal] = position.split("-") as [
      "top" | "bottom",
      "left" | "center" | "right",
   ];
   return { vertical, horizontal };
}

// ── Server-side validation (settings PUT) ───────────────────

export function validateNotificationPrefsInConfig(
   customConfig: unknown,
): { ok: true } | { ok: false; message: string } {
   const raw = asConfigObject(customConfig)[NOTIFICATION_PREFS_KEY];
   if (raw === undefined || raw === null) return { ok: true };
   if (typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, message: `${NOTIFICATION_PREFS_KEY} must be an object.` };
   }
   const root = raw as Record<string, unknown>;
   if (root.events !== undefined && root.events !== null) {
      if (typeof root.events !== "object" || Array.isArray(root.events)) {
         return { ok: false, message: "notificationPrefs.events must be an object." };
      }
      for (const [key, value] of Object.entries(
         root.events as Record<string, unknown>,
      )) {
         if (!value || typeof value !== "object" || Array.isArray(value)) {
            return {
               ok: false,
               message: `Notification preference for "${key}" must be an object.`,
            };
         }
         const e = value as Record<string, unknown>;
         if (e.toast !== undefined && typeof e.toast !== "boolean") {
            return { ok: false, message: `Notification preference for "${key}": toast must be true or false.` };
         }
         if (e.sound !== undefined && typeof e.sound !== "boolean") {
            return { ok: false, message: `Notification preference for "${key}": sound must be true or false.` };
         }
         if (e.soundId !== undefined && !isKnownSoundId(e.soundId)) {
            return { ok: false, message: `Notification preference for "${key}": unknown sound.` };
         }
         if (e.browser !== undefined && typeof e.browser !== "boolean") {
            return { ok: false, message: `Notification preference for "${key}": browser must be true or false.` };
         }
      }
   }
   if (root.toast !== undefined && root.toast !== null) {
      if (typeof root.toast !== "object" || Array.isArray(root.toast)) {
         return { ok: false, message: "notificationPrefs.toast must be an object." };
      }
      const t = root.toast as Record<string, unknown>;
      if (
         t.position !== undefined &&
         !TOAST_POSITION_OPTIONS.some((o) => o.key === t.position)
      ) {
         return { ok: false, message: "notificationPrefs.toast.position is not a supported position." };
      }
      if (
         t.durationMs !== undefined &&
         t.durationMs !== null &&
         (typeof t.durationMs !== "number" || t.durationMs < 1000 || t.durationMs > 30000)
      ) {
         return { ok: false, message: "notificationPrefs.toast.durationMs must be between 1000 and 30000, or null." };
      }
      if (
         t.style !== undefined &&
         !["standard", "filled", "outlined"].includes(t.style as string)
      ) {
         return { ok: false, message: "notificationPrefs.toast.style is not a supported style." };
      }
      if (t.showClose !== undefined && typeof t.showClose !== "boolean") {
         return { ok: false, message: "notificationPrefs.toast.showClose must be true or false." };
      }
      if (t.clickawayDismiss !== undefined && typeof t.clickawayDismiss !== "boolean") {
         return { ok: false, message: "notificationPrefs.toast.clickawayDismiss must be true or false." };
      }
   }
   if (root.globals !== undefined && root.globals !== null) {
      if (typeof root.globals !== "object" || Array.isArray(root.globals)) {
         return { ok: false, message: "notificationPrefs.globals must be an object." };
      }
      const g = root.globals as Record<string, unknown>;
      for (const key of ["enabled", "toastEnabled", "soundEnabled", "browserEnabled"] as const) {
         if (g[key] !== undefined && typeof g[key] !== "boolean") {
            return { ok: false, message: `notificationPrefs.globals.${key} must be true or false.` };
         }
      }
      for (const key of ["defaultSoundId", "messageSoundId"] as const) {
         if (g[key] !== undefined && !isKnownSoundId(g[key])) {
            return { ok: false, message: `notificationPrefs.globals.${key} is not a supported sound.` };
         }
      }
      if (g.quietHours !== undefined && g.quietHours !== null) {
         if (typeof g.quietHours !== "object" || Array.isArray(g.quietHours)) {
            return { ok: false, message: "notificationPrefs.globals.quietHours must be an object." };
         }
         const qh = g.quietHours as Record<string, unknown>;
         if (qh.enabled !== undefined && typeof qh.enabled !== "boolean") {
            return { ok: false, message: "notificationPrefs.globals.quietHours.enabled must be true or false." };
         }
         if (qh.start !== undefined && !isValidTimeString(qh.start)) {
            return { ok: false, message: "notificationPrefs.globals.quietHours.start must be an HH:MM time." };
         }
         if (qh.end !== undefined && !isValidTimeString(qh.end)) {
            return { ok: false, message: "notificationPrefs.globals.quietHours.end must be an HH:MM time." };
         }
      }
      if (
         g.retentionDays !== undefined &&
         g.retentionDays !== null &&
         !RETENTION_OPTIONS.some((o) => o.value === g.retentionDays)
      ) {
         return { ok: false, message: "notificationPrefs.globals.retentionDays is not a supported period." };
      }
   }
   return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Sound-only access for limited users (2026-12-06)                    */
/*                                                                     */
/* Every authenticated role may change the notification SOUND          */
/* preferences (the globals sound gate and the two sound choices).     */
/* Users without the settings permission reach them through Chat       */
/* Settings and save via PUT /api/settings/limited, which accepts      */
/* notificationPrefs only as a carrier for these three fields: the     */
/* picker below extracts them (sanitized), and the applier merges      */
/* them over the STORED prefs — per-event prefs and every other        */
/* globals field are preserved exactly, so a limited save can never    */
/* become a back door into the rest of Notifications & System.         */
/* ------------------------------------------------------------------ */

export interface NotificationSoundGlobals {
   soundEnabled?: boolean;
   defaultSoundId?: string;
   messageSoundId?: string;
}

/** Extract the sanitized sound-only globals from a raw prefs value. */
export function pickNotificationSoundGlobals(
   rawPrefs: unknown,
): NotificationSoundGlobals {
   const root =
      rawPrefs && typeof rawPrefs === "object" && !Array.isArray(rawPrefs)
         ? (rawPrefs as Record<string, unknown>)
         : {};
   const globals =
      root.globals &&
      typeof root.globals === "object" &&
      !Array.isArray(root.globals)
         ? (root.globals as Record<string, unknown>)
         : {};
   const out: NotificationSoundGlobals = {};
   if (typeof globals.soundEnabled === "boolean") {
      out.soundEnabled = globals.soundEnabled;
   }
   if (isKnownSoundId(globals.defaultSoundId)) {
      out.defaultSoundId = globals.defaultSoundId as string;
   }
   if (isKnownSoundId(globals.messageSoundId)) {
      out.messageSoundId = globals.messageSoundId as string;
   }
   return out;
}

/**
 * The stored notification prefs (resolved from a customConfig)
 * with a sound-globals subset applied. Everything else —
 * per-event prefs, quiet hours, retention, the master and
 * browser/toast gates — keeps its stored, resolved value.
 */
export function applyNotificationSoundGlobals(
   customConfig: unknown,
   subset: NotificationSoundGlobals,
): NotificationPrefs {
   const stored = resolveNotificationPrefs(customConfig);
   return {
      ...stored,
      globals: { ...stored.globals, ...subset },
   };
}
