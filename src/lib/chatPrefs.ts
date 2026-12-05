/**
 * Chat preferences & device-local chat data (Settings
 * Phase B, 2026-12-05).
 *
 * Everything in this module is PER-DEVICE, stored in
 * localStorage — the same pattern as the appearance store
 * ("customize"). Prefs apply immediately and are NOT part of
 * the store-wide Settings form.
 *
 * Stores:
 *   - ChatPrefs ("devx-chat-prefs") — behaviour/display
 *     preferences. Every key has a real consumer:
 *       enterToSend       → composer (Writing.tsx)
 *       showSendButton    → composer send button (Writing.tsx)
 *       conversationSorting → conversation list (Chat Sidebar)
 *       rememberLastConversation → Chat page initial selection
 *       preserveDrafts    → composer drafts (Writing.tsx)
 *       showTimestamps    → message bubbles (ChatBox)
 *       showAvatars       → message bubbles (ChatBox)
 *       compactLayout     → message bubbles (ChatBox)
 *       soundEnabled      → Header delivery: chat sound gate
 *       chatToasts        → Header delivery: chat toast gate
 *   - Conversation marks ("devx-chat-marks") — pinned and
 *     archived conversation ids (+ names for display in
 *     Settings). Presentation only: shared conversation
 *     records are never modified.
 *   - Drafts ("devx-chat-drafts") — unsent composer text per
 *     conversation, only written when preserveDrafts is on.
 *   - Quick replies ("devx-chat-quick-replies") — the user's
 *     own saved reply snippets, managed in Settings → Chat
 *     and inserted from the composer.
 *   - Last conversation ("devx-chat-last-conversation").
 */
import { useEffect, useState } from "react";

/* ------------------------------------------------------------------ */
/* Preferences                                                         */
/* ------------------------------------------------------------------ */

export type ConversationSorting = "latest" | "unread" | "alphabetical";

export interface ChatPrefs {
   enterToSend: boolean;
   showSendButton: boolean;
   conversationSorting: ConversationSorting;
   rememberLastConversation: boolean;
   preserveDrafts: boolean;
   showTimestamps: boolean;
   showAvatars: boolean;
   compactLayout: boolean;
   soundEnabled: boolean;
   chatToasts: boolean;
}

export const CHAT_PREFS_STORAGE_KEY = "devx-chat-prefs";
export const CHAT_PREFS_EVENT = "devx:chat-prefs";

export const DEFAULT_CHAT_PREFS: ChatPrefs = {
   enterToSend: true,
   showSendButton: true,
   conversationSorting: "latest",
   rememberLastConversation: false,
   preserveDrafts: false,
   // Timestamps are part of the current UI; avatars are not
   // rendered beside bubbles today, so that default keeps
   // the existing look until the user opts in.
   showTimestamps: true,
   showAvatars: false,
   compactLayout: false,
   soundEnabled: true,
   chatToasts: true,
};

const boolOr = (v: unknown, fallback: boolean): boolean =>
   typeof v === "boolean" ? v : fallback;

/** Validate/merge untrusted stored data over the defaults. */
export function parseChatPrefs(raw: unknown): ChatPrefs {
   if (!raw || typeof raw !== "object") return { ...DEFAULT_CHAT_PREFS };
   const r = raw as Record<string, unknown>;
   const d = DEFAULT_CHAT_PREFS;
   return {
      enterToSend: boolOr(r.enterToSend, d.enterToSend),
      showSendButton: boolOr(r.showSendButton, d.showSendButton),
      conversationSorting:
         r.conversationSorting === "unread" ||
         r.conversationSorting === "alphabetical" ||
         r.conversationSorting === "latest"
            ? r.conversationSorting
            : d.conversationSorting,
      rememberLastConversation: boolOr(
         r.rememberLastConversation,
         d.rememberLastConversation,
      ),
      preserveDrafts: boolOr(r.preserveDrafts, d.preserveDrafts),
      showTimestamps: boolOr(r.showTimestamps, d.showTimestamps),
      showAvatars: boolOr(r.showAvatars, d.showAvatars),
      compactLayout: boolOr(r.compactLayout, d.compactLayout),
      soundEnabled: boolOr(r.soundEnabled, d.soundEnabled),
      chatToasts: boolOr(r.chatToasts, d.chatToasts),
   };
}

function readKey(key: string): unknown {
   if (typeof window === "undefined") return null;
   try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
   } catch {
      return null;
   }
}

function writeKey(key: string, value: unknown): void {
   if (typeof window === "undefined") return;
   try {
      window.localStorage.setItem(key, JSON.stringify(value));
      window.dispatchEvent(new Event(CHAT_PREFS_EVENT));
   } catch {
      // Storage unavailable (private mode, quota) — prefs
      // simply don't persist; the app keeps working.
   }
}

export function readChatPrefs(): ChatPrefs {
   return parseChatPrefs(readKey(CHAT_PREFS_STORAGE_KEY));
}

export function writeChatPrefs(patch: Partial<ChatPrefs>): ChatPrefs {
   const next = { ...readChatPrefs(), ...patch };
   writeKey(CHAT_PREFS_STORAGE_KEY, next);
   return next;
}

export function subscribeChatPrefs(callback: () => void): () => void {
   if (typeof window === "undefined") return () => {};
   window.addEventListener(CHAT_PREFS_EVENT, callback);
   window.addEventListener("storage", callback);
   return () => {
      window.removeEventListener(CHAT_PREFS_EVENT, callback);
      window.removeEventListener("storage", callback);
   };
}

/** React hook: current chat prefs, updated live on change. */
export function useChatPrefs(): ChatPrefs {
   const [prefs, setPrefs] = useState<ChatPrefs>(() => readChatPrefs());
   useEffect(() => subscribeChatPrefs(() => setPrefs(readChatPrefs())), []);
   return prefs;
}

/* ------------------------------------------------------------------ */
/* Pinned / archived conversations (device-local presentation)         */
/* ------------------------------------------------------------------ */

export interface ConversationMark {
   id: string;
   name: string;
}

export interface ChatMarks {
   pinned: ConversationMark[];
   archived: ConversationMark[];
}

export const CHAT_MARKS_STORAGE_KEY = "devx-chat-marks";

export function parseChatMarks(raw: unknown): ChatMarks {
   const empty: ChatMarks = { pinned: [], archived: [] };
   if (!raw || typeof raw !== "object") return empty;
   const r = raw as Record<string, unknown>;
   const list = (v: unknown): ConversationMark[] =>
      Array.isArray(v)
         ? v
              .filter(
                 (m): m is ConversationMark =>
                    !!m &&
                    typeof m === "object" &&
                    typeof (m as ConversationMark).id === "string",
              )
              .map((m) => ({
                 id: m.id,
                 name: typeof m.name === "string" ? m.name : "",
              }))
         : [];
   return { pinned: list(r.pinned), archived: list(r.archived) };
}

export function readChatMarks(): ChatMarks {
   return parseChatMarks(readKey(CHAT_MARKS_STORAGE_KEY));
}

export function toggleConversationMark(
   kind: "pinned" | "archived",
   mark: ConversationMark,
): ChatMarks {
   const marks = readChatMarks();
   const exists = marks[kind].some((m) => m.id === mark.id);
   const next: ChatMarks = {
      ...marks,
      [kind]: exists
         ? marks[kind].filter((m) => m.id !== mark.id)
         : [...marks[kind], mark],
   };
   writeKey(CHAT_MARKS_STORAGE_KEY, next);
   return next;
}

export function removeConversationMark(
   kind: "pinned" | "archived",
   id: string,
): ChatMarks {
   const marks = readChatMarks();
   const next: ChatMarks = {
      ...marks,
      [kind]: marks[kind].filter((m) => m.id !== id),
   };
   writeKey(CHAT_MARKS_STORAGE_KEY, next);
   return next;
}

/** React hook: current pin/archive marks, updated live. */
export function useChatMarks(): ChatMarks {
   const [marks, setMarks] = useState<ChatMarks>(() => readChatMarks());
   useEffect(() => subscribeChatPrefs(() => setMarks(readChatMarks())), []);
   return marks;
}

/* ------------------------------------------------------------------ */
/* Drafts                                                              */
/* ------------------------------------------------------------------ */

export const CHAT_DRAFTS_STORAGE_KEY = "devx-chat-drafts";

export function readChatDraft(conversationId: string): string {
   const all = readKey(CHAT_DRAFTS_STORAGE_KEY);
   if (!all || typeof all !== "object") return "";
   const v = (all as Record<string, unknown>)[conversationId];
   return typeof v === "string" ? v : "";
}

export function writeChatDraft(conversationId: string, html: string): void {
   const all = readKey(CHAT_DRAFTS_STORAGE_KEY);
   const map: Record<string, string> =
      all && typeof all === "object" ? { ...(all as Record<string, string>) } : {};
   if (html) map[conversationId] = html;
   else delete map[conversationId];
   writeKey(CHAT_DRAFTS_STORAGE_KEY, map);
}

/* ------------------------------------------------------------------ */
/* Last opened conversation                                            */
/* ------------------------------------------------------------------ */

export const CHAT_LAST_STORAGE_KEY = "devx-chat-last-conversation";

export function readLastConversationId(): string | null {
   const v = readKey(CHAT_LAST_STORAGE_KEY);
   return typeof v === "string" && v ? v : null;
}

export function writeLastConversationId(id: string): void {
   writeKey(CHAT_LAST_STORAGE_KEY, id);
}

/* ------------------------------------------------------------------ */
/* Quick replies                                                       */
/* ------------------------------------------------------------------ */

export interface QuickReply {
   id: string;
   title: string;
   text: string;
}

export const CHAT_QUICK_REPLIES_STORAGE_KEY = "devx-chat-quick-replies";

export function parseQuickReplies(raw: unknown): QuickReply[] {
   if (!Array.isArray(raw)) return [];
   return raw
      .filter(
         (q): q is QuickReply =>
            !!q &&
            typeof q === "object" &&
            typeof (q as QuickReply).id === "string" &&
            typeof (q as QuickReply).text === "string" &&
            (q as QuickReply).text.trim().length > 0,
      )
      .map((q) => ({
         id: q.id,
         title: typeof q.title === "string" ? q.title : "",
         text: q.text,
      }));
}

export function readQuickReplies(): QuickReply[] {
   return parseQuickReplies(readKey(CHAT_QUICK_REPLIES_STORAGE_KEY));
}

export function saveQuickReplies(list: QuickReply[]): QuickReply[] {
   const clean = parseQuickReplies(list);
   writeKey(CHAT_QUICK_REPLIES_STORAGE_KEY, clean);
   return clean;
}

export function upsertQuickReply(input: {
   id?: string;
   title: string;
   text: string;
}): QuickReply[] {
   const text = input.text.trim();
   if (!text) return readQuickReplies(); // empty replies are rejected
   const list = readQuickReplies();
   if (input.id) {
      return saveQuickReplies(
         list.map((q) =>
            q.id === input.id ? { ...q, title: input.title.trim(), text } : q,
         ),
      );
   }
   const id = `qr_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
   return saveQuickReplies([
      ...list,
      { id, title: input.title.trim(), text },
   ]);
}

export function deleteQuickReply(id: string): QuickReply[] {
   return saveQuickReplies(readQuickReplies().filter((q) => q.id !== id));
}

/** React hook: current quick replies, updated live. */
export function useQuickReplies(): QuickReply[] {
   const [list, setList] = useState<QuickReply[]>(() => readQuickReplies());
   useEffect(
      () => subscribeChatPrefs(() => setList(readQuickReplies())),
      [],
   );
   return list;
}
