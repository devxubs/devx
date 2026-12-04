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
 * exist in this codebase — nothing else is offered:
 * - "Inventory": low-stock alerts from the stock engine
 *   (generation itself is gated separately by the
 *   enableLowStockAlert setting; these prefs only govern the
 *   toast + sound presentation when one arrives).
 * - "Chat": new chat message notifications.
 * - "default": any other category (e.g. notifications created
 *   through the notifications API) — labelled "Other".
 * There are no order/payment/courier notification producers
 * today, so no rows pretend otherwise.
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
   /** Global sound gate, applied on top of per-event sound prefs. */
   soundEnabled: boolean;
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
   soundEnabled: true,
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

export const NOTIFICATION_EVENT_ROWS: {
   key: string;
   label: string;
   desc: string;
}[] = [
   {
      key: "Inventory",
      label: "Low Stock Alerts",
      desc: "Stock engine alerts when a product crosses its low-stock threshold",
   },
   {
      key: "Chat",
      label: "Chat Messages",
      desc: "New message in a team chat conversation",
   },
   {
      key: "default",
      label: "Other Notifications",
      desc: "Any other notification category, including ones added later",
   },
];

export const KNOWN_EVENT_KEYS = NOTIFICATION_EVENT_ROWS.map((r) => r.key);

export const DEFAULT_EVENT_PREF: NotificationEventPref = {
   toast: true,
   sound: false,
   soundId: "chime",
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

function resolveEventPref(raw: unknown): NotificationEventPref {
   const e =
      raw && typeof raw === "object" && !Array.isArray(raw)
         ? (raw as Record<string, unknown>)
         : {};
   return {
      toast: typeof e.toast === "boolean" ? e.toast : DEFAULT_EVENT_PREF.toast,
      sound: typeof e.sound === "boolean" ? e.sound : DEFAULT_EVENT_PREF.sound,
      soundId: isKnownSoundId(e.soundId)
         ? (e.soundId as string)
         : DEFAULT_EVENT_PREF.soundId,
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
      soundEnabled:
         typeof g.soundEnabled === "boolean"
            ? g.soundEnabled
            : DEFAULT_GLOBALS.soundEnabled,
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
   for (const key of KNOWN_EVENT_KEYS) {
      events[key] = resolveEventPref(rawEvents[key]);
   }
   // Preserve any additional stored categories (forward-compat).
   for (const [key, value] of Object.entries(rawEvents)) {
      if (!(key in events)) events[key] = resolveEventPref(value);
   }
   return { events, toast: resolveToastConfig(root.toast), globals: resolveGlobals(root.globals) };
}

/** The effective preference for one notification category. */
export function eventPrefForCategory(
   prefs: NotificationPrefs,
   category: unknown,
): NotificationEventPref {
   if (typeof category === "string" && prefs.events[category]) {
      return prefs.events[category];
   }
   return prefs.events.default ?? DEFAULT_EVENT_PREF;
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
      for (const key of ["enabled", "soundEnabled", "browserEnabled"] as const) {
         if (g[key] !== undefined && typeof g[key] !== "boolean") {
            return { ok: false, message: `notificationPrefs.globals.${key} must be true or false.` };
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
