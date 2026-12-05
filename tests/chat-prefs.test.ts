import { describe, it, expect } from "vitest";
import {
   DEFAULT_CHAT_PREFS,
   parseChatMarks,
   parseChatPrefs,
} from "../src/lib/chatPrefs";

describe("parseChatPrefs", () => {
   it("returns the defaults for missing or invalid data", () => {
      expect(parseChatPrefs(null)).toEqual(DEFAULT_CHAT_PREFS);
      expect(parseChatPrefs(undefined)).toEqual(DEFAULT_CHAT_PREFS);
      expect(parseChatPrefs("nope")).toEqual(DEFAULT_CHAT_PREFS);
      expect(parseChatPrefs(42)).toEqual(DEFAULT_CHAT_PREFS);
   });

   it("keeps stored boolean values", () => {
      const prefs = parseChatPrefs({
         enterToSend: false,
         soundEnabled: false,
         compactLayout: true,
         showSendButton: false,
         showTimestamps: false,
         showAvatars: true,
         chatToasts: false,
         rememberLastConversation: true,
         preserveDrafts: true,
      });
      expect(prefs.enterToSend).toBe(false);
      expect(prefs.soundEnabled).toBe(false);
      expect(prefs.compactLayout).toBe(true);
      expect(prefs.showSendButton).toBe(false);
      expect(prefs.showTimestamps).toBe(false);
      expect(prefs.showAvatars).toBe(true);
      expect(prefs.chatToasts).toBe(false);
      expect(prefs.rememberLastConversation).toBe(true);
      expect(prefs.preserveDrafts).toBe(true);
   });

   it("validates the sorting enum", () => {
      expect(parseChatPrefs({ conversationSorting: "unread" }).conversationSorting).toBe("unread");
      expect(parseChatPrefs({ conversationSorting: "alphabetical" }).conversationSorting).toBe("alphabetical");
      expect(parseChatPrefs({ conversationSorting: "bogus" }).conversationSorting).toBe("latest");
      expect(parseChatPrefs({ conversationSorting: 5 }).conversationSorting).toBe("latest");
   });

   it("falls back per-field for non-boolean values", () => {
      const prefs = parseChatPrefs({
         enterToSend: "yes",
         soundEnabled: false,
         compactLayout: 1,
      });
      expect(prefs.enterToSend).toBe(DEFAULT_CHAT_PREFS.enterToSend);
      expect(prefs.soundEnabled).toBe(false);
      expect(prefs.compactLayout).toBe(DEFAULT_CHAT_PREFS.compactLayout);
   });

   it("ignores unknown keys", () => {
      const prefs = parseChatPrefs({ enterToSend: false, extra: true });
      expect(prefs.enterToSend).toBe(false);
      expect((prefs as any).extra).toBeUndefined();
   });

   it("defaults preserve the behaviour that predates the settings", () => {
      // Enter sent messages, sounds and toasts played, the
      // send button and timestamps were visible, and bubbles
      // had no avatars before these preferences existed.
      expect(DEFAULT_CHAT_PREFS.enterToSend).toBe(true);
      expect(DEFAULT_CHAT_PREFS.soundEnabled).toBe(true);
      expect(DEFAULT_CHAT_PREFS.chatToasts).toBe(true);
      expect(DEFAULT_CHAT_PREFS.showSendButton).toBe(true);
      expect(DEFAULT_CHAT_PREFS.showTimestamps).toBe(true);
      expect(DEFAULT_CHAT_PREFS.showAvatars).toBe(false);
      expect(DEFAULT_CHAT_PREFS.compactLayout).toBe(false);
      expect(DEFAULT_CHAT_PREFS.conversationSorting).toBe("latest");
   });
});

describe("parseChatMarks", () => {
   it("returns empty lists for invalid data", () => {
      expect(parseChatMarks(null)).toEqual({ pinned: [], archived: [] });
      expect(parseChatMarks("x")).toEqual({ pinned: [], archived: [] });
      expect(parseChatMarks({ pinned: "no" })).toEqual({ pinned: [], archived: [] });
   });

   it("keeps valid marks and drops malformed ones", () => {
      const marks = parseChatMarks({
         pinned: [{ id: "c1", name: "A" }, { name: "no id" }, null],
         archived: [{ id: "c2" }],
      });
      expect(marks.pinned).toEqual([{ id: "c1", name: "A" }]);
      expect(marks.archived).toEqual([{ id: "c2", name: "" }]);
   });
});

// Quick replies moved to the server (2026-12-06): their parser
// and validation are covered by tests/quick-replies.test.ts.
