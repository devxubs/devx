import { describe, expect, it } from "vitest";
import {
   applyNotificationSoundGlobals,
   BROWSER_PERMISSION_META,
   DEFAULT_GLOBALS,
   DEFAULT_TOAST_CONFIG,
   deriveBrowserPermissionState,
   eventPrefForCategory,
   isWithinQuietHours,
   pickNotificationSoundGlobals,
   resolveNotificationPrefs,
   soundIdForCategory,
   toastAnchorOrigin,
   validateNotificationPrefsInConfig,
} from "../src/lib/notificationPrefs";

describe("resolveNotificationPrefs", () => {
   it("returns the defaults for absent or malformed config", () => {
      const prefs = resolveNotificationPrefs(undefined);
      expect(prefs.toast).toEqual(DEFAULT_TOAST_CONFIG);
      expect(prefs.events["inventory.low_stock"]).toEqual({ toast: true, sound: false, soundId: "alert", browser: false });
      expect(prefs.events["chat.new_message"]).toBeDefined();
      expect(prefs.events["system.alerts"]).toBeDefined();
      expect(prefs.events["order.created"]).toBeDefined();
      expect(resolveNotificationPrefs({ notificationPrefs: "x" }).toast).toEqual(DEFAULT_TOAST_CONFIG);
   });

   it("merges stored values over the defaults and sanitizes bad ones", () => {
      const prefs = resolveNotificationPrefs({
         notificationPrefs: {
            events: {
               Inventory: { toast: false, sound: true, soundId: "ding" },
               Chat: { soundId: "not-a-sound" },
            },
            toast: { position: "top-left", durationMs: null, style: "filled", showClose: false },
         },
      });
      // Legacy keys migrate onto their registry events.
      expect(prefs.events["inventory.low_stock"]).toEqual({ toast: false, sound: true, soundId: "ding", browser: false });
      // Unknown sound falls back to the event's own default; untouched fields keep defaults.
      expect(prefs.events["chat.new_message"].soundId).toBe("pop");
      expect(prefs.events["chat.new_message"].toast).toBe(true);
      expect(prefs.toast.position).toBe("top-left");
      expect(prefs.toast.durationMs).toBeNull();
      expect(prefs.toast.style).toBe("filled");
      expect(prefs.toast.showClose).toBe(false);
      expect(prefs.toast.clickawayDismiss).toBe(true);
   });

   it("rejects an out-of-range duration back to the default", () => {
      const prefs = resolveNotificationPrefs({
         notificationPrefs: { toast: { durationMs: 50 } },
      });
      expect(prefs.toast.durationMs).toBe(4000);
   });
});

describe("eventPrefForCategory", () => {
   it("uses the category row and falls back to the default row", () => {
      const prefs = resolveNotificationPrefs({
         notificationPrefs: {
            events: {
               Inventory: { toast: false },
               default: { sound: true, soundId: "pop" },
            },
         },
      });
      expect(eventPrefForCategory(prefs, "Inventory").toast).toBe(false);
      const other = eventPrefForCategory(prefs, "SomethingElse");
      expect(other.sound).toBe(true);
      expect(other.soundId).toBe("pop");
      expect(eventPrefForCategory(prefs, undefined).sound).toBe(true);
   });
});

describe("toastAnchorOrigin", () => {
   it("maps position keys to MUI anchors", () => {
      expect(toastAnchorOrigin("bottom-right")).toEqual({ vertical: "bottom", horizontal: "right" });
      expect(toastAnchorOrigin("top-left")).toEqual({ vertical: "top", horizontal: "left" });
      expect(toastAnchorOrigin("bottom-center")).toEqual({ vertical: "bottom", horizontal: "center" });
   });
});

describe("validateNotificationPrefsInConfig", () => {
   it("accepts absent values and a well-formed object", () => {
      expect(validateNotificationPrefsInConfig({})).toEqual({ ok: true });
      expect(
         validateNotificationPrefsInConfig({
            notificationPrefs: {
               events: { Inventory: { toast: false, sound: true, soundId: "ding" } },
               toast: { position: "top-right", durationMs: 6000, style: "outlined", showClose: true, clickawayDismiss: false },
            },
         }),
      ).toEqual({ ok: true });
   });

   it("rejects unknown sounds, positions, styles and bad durations", () => {
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { events: { Chat: { soundId: "siren" } } } }).ok).toBe(false);
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { toast: { position: "middle" } } }).ok).toBe(false);
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { toast: { style: "neon" } } }).ok).toBe(false);
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { toast: { durationMs: 10 } } }).ok).toBe(false);
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { events: { Chat: { toast: "yes" } } } }).ok).toBe(false);
   });
});

describe("notification globals", () => {
   it("defaults are delivered with absent config", () => {
      expect(resolveNotificationPrefs(undefined).globals).toEqual(DEFAULT_GLOBALS);
   });

   it("merges stored globals and sanitizes bad ones", () => {
      const prefs = resolveNotificationPrefs({
         notificationPrefs: {
            globals: {
               enabled: false,
               browserEnabled: true,
               quietHours: { enabled: true, start: "23:30", end: "06:15" },
               retentionDays: 60,
            },
         },
      });
      expect(prefs.globals.enabled).toBe(false);
      expect(prefs.globals.soundEnabled).toBe(true);
      expect(prefs.globals.browserEnabled).toBe(true);
      expect(prefs.globals.quietHours).toEqual({ enabled: true, start: "23:30", end: "06:15" });
      expect(prefs.globals.retentionDays).toBe(60);

      const bad = resolveNotificationPrefs({
         notificationPrefs: {
            globals: {
               enabled: "no",
               quietHours: { start: "25:00" },
               retentionDays: 45,
            },
         },
      });
      expect(bad.globals.enabled).toBe(true);
      expect(bad.globals.quietHours.start).toBe("22:00");
      expect(bad.globals.retentionDays).toBeNull();
   });

   it("validator accepts well-formed globals and rejects bad ones", () => {
      expect(
         validateNotificationPrefsInConfig({
            notificationPrefs: {
               globals: {
                  enabled: false,
                  soundEnabled: true,
                  browserEnabled: false,
                  quietHours: { enabled: true, start: "22:00", end: "07:00" },
                  retentionDays: 90,
               },
            },
         }),
      ).toEqual({ ok: true });
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { globals: { enabled: "yes" } } }).ok).toBe(false);
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { globals: { quietHours: { start: "9pm" } } } }).ok).toBe(false);
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { globals: { retentionDays: 45 } } }).ok).toBe(false);
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { globals: "x" } }).ok).toBe(false);
   });

   it("centralized sounds: defaults, stored values, and bad-value fallback", () => {
      const fresh = resolveNotificationPrefs(undefined);
      expect(fresh.globals.defaultSoundId).toBe("chime");
      expect(fresh.globals.messageSoundId).toBe("pop");
      const stored = resolveNotificationPrefs({
         notificationPrefs: { globals: { defaultSoundId: "ding", messageSoundId: "success" } },
      });
      expect(stored.globals.defaultSoundId).toBe("ding");
      expect(stored.globals.messageSoundId).toBe("success");
      const bad = resolveNotificationPrefs({
         notificationPrefs: { globals: { defaultSoundId: "siren", messageSoundId: 42 } },
      });
      expect(bad.globals.defaultSoundId).toBe("chime");
      expect(bad.globals.messageSoundId).toBe("pop");
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { globals: { defaultSoundId: "siren" } } }).ok).toBe(false);
      expect(validateNotificationPrefsInConfig({ notificationPrefs: { globals: { messageSoundId: "urgent" } } }).ok).toBe(true);
   });

   it("soundIdForCategory routes chat to the message sound and everything else to the default", () => {
      const prefs = resolveNotificationPrefs({
         notificationPrefs: { globals: { defaultSoundId: "ding", messageSoundId: "success" } },
      });
      expect(soundIdForCategory(prefs, "chat.new_message")).toBe("success");
      expect(soundIdForCategory(prefs, "Chat")).toBe("success");
      expect(soundIdForCategory(prefs, "order.created")).toBe("ding");
      expect(soundIdForCategory(prefs, "inventory.low_stock")).toBe("ding");
      expect(soundIdForCategory(prefs, "Inventory")).toBe("ding");
      expect(soundIdForCategory(prefs, "something.unknown")).toBe("ding");
      expect(soundIdForCategory(prefs, undefined)).toBe("ding");
   });
});

describe("isWithinQuietHours", () => {
   const at = (h: number, m = 0) => new Date(2026, 0, 5, h, m);
   it("is never quiet when disabled or the window is empty", () => {
      expect(isWithinQuietHours({ enabled: false, start: "22:00", end: "07:00" }, at(23))).toBe(false);
      expect(isWithinQuietHours({ enabled: true, start: "07:00", end: "07:00" }, at(7))).toBe(false);
   });
   it("handles a same-day window", () => {
      const qh = { enabled: true, start: "13:00", end: "14:00" };
      expect(isWithinQuietHours(qh, at(12, 59))).toBe(false);
      expect(isWithinQuietHours(qh, at(13, 30))).toBe(true);
      expect(isWithinQuietHours(qh, at(14, 0))).toBe(false);
   });
   it("handles an overnight window", () => {
      const qh = { enabled: true, start: "22:00", end: "07:00" };
      expect(isWithinQuietHours(qh, at(21, 59))).toBe(false);
      expect(isWithinQuietHours(qh, at(23, 30))).toBe(true);
      expect(isWithinQuietHours(qh, at(3, 0))).toBe(true);
      expect(isWithinQuietHours(qh, at(7, 0))).toBe(false);
      expect(isWithinQuietHours(qh, at(12, 0))).toBe(false);
   });
});

describe("deriveBrowserPermissionState", () => {
   it("insecure context wins over everything", () => {
      expect(
         deriveBrowserPermissionState({ isSecureContext: false, hasNotificationApi: false, permission: null }),
      ).toBe("insecure");
      expect(
         deriveBrowserPermissionState({ isSecureContext: false, hasNotificationApi: true, permission: "granted" }),
      ).toBe("insecure");
   });
   it("missing API (or unknown permission) is unsupported", () => {
      expect(
         deriveBrowserPermissionState({ isSecureContext: true, hasNotificationApi: false, permission: null }),
      ).toBe("unsupported");
      expect(
         deriveBrowserPermissionState({ isSecureContext: true, hasNotificationApi: true, permission: null }),
      ).toBe("unsupported");
   });
   it("passes the API permission through", () => {
      for (const p of ["granted", "denied", "default"] as const) {
         expect(
            deriveBrowserPermissionState({ isSecureContext: true, hasNotificationApi: true, permission: p }),
         ).toBe(p);
      }
   });
   it("every state has a label and helper", () => {
      for (const state of ["granted", "denied", "default", "unsupported", "insecure"] as const) {
         expect(BROWSER_PERMISSION_META[state].label.length).toBeGreaterThan(0);
         expect(BROWSER_PERMISSION_META[state].helper.length).toBeGreaterThan(0);
      }
   });
});

describe("event registry (Global Preferences upgrade)", () => {
   it("covers the brief events plus the Phase C4 security events, across the groups", async () => {
      const { NOTIFICATION_EVENTS, NOTIFICATION_EVENT_GROUPS } = await import("../src/lib/notificationPrefs");
      expect(NOTIFICATION_EVENTS.length).toBe(43);
      expect(NOTIFICATION_EVENT_GROUPS).toContain("Security");
      for (const def of NOTIFICATION_EVENTS) {
         expect(NOTIFICATION_EVENT_GROUPS).toContain(def.group);
         expect(def.label.length).toBeGreaterThan(0);
         if (!def.available) expect(def.unavailableReason?.length).toBeGreaterThan(0);
      }
   });

   it("marks exactly the producer-backed events available", async () => {
      const { NOTIFICATION_EVENTS } = await import("../src/lib/notificationPrefs");
      const available = NOTIFICATION_EVENTS.filter((e) => e.available).map((e) => e.key).sort();
      expect(available).toEqual([
         "chat.new_message",
         "courier.booked",
         "courier.booking_ambiguous",
         "courier.booking_failed",
         "courier.cancelled",
         "courier.connection_failed",
         "courier.delivered",
         "courier.exception",
         "courier.returned",
         "customer.created",
         "finance.expense_created",
         "inventory.low_stock",
         "inventory.out_of_stock",
         "order.cancelled",
         "order.confirmed",
         "order.created",
         "order.delivered",
         "order.processing",
         "order.shipped",
         "product.added",
         "purchase.created",
         "security.failed_logins",
         "security.password_changed",
         "security.two_factor_reset",
         "system.alerts",
      ]);
   });

   it("resolves per-event browser prefs and registry categories", () => {
      const prefs = resolveNotificationPrefs({
         notificationPrefs: {
            events: { "order.created": { browser: true, soundId: "success" } },
         },
      });
      expect(prefs.events["order.created"].browser).toBe(true);
      expect(prefs.events["order.created"].soundId).toBe("success");
      expect(eventPrefForCategory(prefs, "order.created").browser).toBe(true);
      // Legacy categories resolve through their aliases.
      expect(eventPrefForCategory(prefs, "Inventory")).toBe(prefs.events["inventory.low_stock"]);
      expect(eventPrefForCategory(prefs, "Chat")).toBe(prefs.events["chat.new_message"]);
      expect(eventPrefForCategory(prefs, "Whatever")).toBe(prefs.events["system.alerts"]);
   });

   it("validator rejects a non-boolean browser pref and accepts the new sounds", () => {
      expect(
         validateNotificationPrefsInConfig({
            notificationPrefs: { events: { "order.created": { browser: "yes" } } },
         }).ok,
      ).toBe(false);
      expect(
         validateNotificationPrefsInConfig({
            notificationPrefs: { events: { "inventory.low_stock": { soundId: "urgent", browser: true } } },
         }),
      ).toEqual({ ok: true });
   });

   it("globals include the toast gate, defaulting on", () => {
      expect(resolveNotificationPrefs(undefined).globals.toastEnabled).toBe(true);
      const prefs = resolveNotificationPrefs({
         notificationPrefs: { globals: { toastEnabled: false } },
      });
      expect(prefs.globals.toastEnabled).toBe(false);
      expect(
         validateNotificationPrefsInConfig({
            notificationPrefs: { globals: { toastEnabled: "no" } },
         }).ok,
      ).toBe(false);
   });
});

describe("notification sound globals (limited-user sound access)", () => {
   it("pickNotificationSoundGlobals keeps only valid sound fields", () => {
      expect(
         pickNotificationSoundGlobals({
            globals: {
               soundEnabled: false,
               defaultSoundId: "beep",
               messageSoundId: "ding",
               browserEnabled: false,
               quietHours: { enabled: true },
            },
            events: { "order.created": { toast: false } },
         }),
      ).toEqual({
         soundEnabled: false,
         defaultSoundId: "beep",
         messageSoundId: "ding",
      });
   });

   it("pickNotificationSoundGlobals drops invalid values", () => {
      expect(
         pickNotificationSoundGlobals({
            globals: { soundEnabled: "yes", defaultSoundId: "nope", messageSoundId: 42 },
         }),
      ).toEqual({});
      expect(pickNotificationSoundGlobals(null)).toEqual({});
      expect(pickNotificationSoundGlobals({})).toEqual({});
   });

   it("applyNotificationSoundGlobals changes only the sound fields", () => {
      const stored = {
         notificationPrefs: {
            globals: { defaultSoundId: "chime", messageSoundId: "pop", browserEnabled: true },
            events: { "order.created": { toast: false, sound: true, browser: false } },
         },
      };
      const merged = applyNotificationSoundGlobals(stored, { messageSoundId: "alarm" });
      expect(merged.globals.messageSoundId).toBe("alarm");
      expect(merged.globals.defaultSoundId).toBe("chime");
      expect(merged.globals.browserEnabled).toBe(true);
      expect(merged.events["order.created"].toast).toBe(false);
   });
});
