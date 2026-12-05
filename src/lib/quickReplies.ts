/**
 * Quick Replies — shared model, parsing and validation.
 *
 * Quick replies are a STORE-WIDE resource: they live in the
 * singleton settings row (customConfig.quickReplies — the same
 * home as paymentMethods and the custom invoice templates, so
 * no schema change), are managed by Admin users only through
 * /api/chat/quick-replies, and are readable by every signed-in
 * user so the chat composer can offer them to all roles.
 *
 * Before 2026-12-06 they were stored per-device in
 * localStorage ("devx-chat-quick-replies"), which meant replies
 * an admin saved in Settings existed only in that one browser
 * — every other user and device saw an empty list. The legacy
 * key is kept here solely so the Settings UI can offer admins
 * a one-time import of their on-device replies.
 */

export interface QuickReply {
   id: string;
   title: string;
   text: string;
}

export const QUICK_REPLIES_KEY = "quickReplies";

/** Legacy per-device storage key (migration source only). */
export const QUICK_REPLIES_STORAGE_KEY = "devx-chat-quick-replies";

export const MAX_QUICK_REPLIES = 50;
export const QUICK_REPLY_TITLE_MAX = 80;
export const QUICK_REPLY_TEXT_MAX = 2000;

function asConfigObject(customConfig: unknown): Record<string, unknown> {
   if (
      !customConfig ||
      typeof customConfig !== "object" ||
      Array.isArray(customConfig)
   ) {
      return {};
   }
   return customConfig as Record<string, unknown>;
}

/**
 * Sanitize an unknown value into a clean quick-reply list:
 * non-array → empty; entries must be objects with a string id
 * and non-empty string text; titles/text are trimmed and
 * capped; duplicate ids keep the first entry; the list is
 * capped at MAX_QUICK_REPLIES. Never throws.
 */
export function parseQuickReplies(raw: unknown): QuickReply[] {
   if (!Array.isArray(raw)) return [];
   const seen = new Set<string>();
   const out: QuickReply[] = [];
   for (const entry of raw) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
         continue;
      }
      const e = entry as Record<string, unknown>;
      if (typeof e.id !== "string" || e.id.trim() === "") continue;
      if (typeof e.text !== "string" || e.text.trim() === "") continue;
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push({
         id: e.id,
         title:
            typeof e.title === "string"
               ? e.title.trim().slice(0, QUICK_REPLY_TITLE_MAX)
               : "",
         text: e.text.trim().slice(0, QUICK_REPLY_TEXT_MAX),
      });
      if (out.length >= MAX_QUICK_REPLIES) break;
   }
   return out;
}

/** The stored quick replies inside a customConfig object. */
export function readQuickRepliesFromConfig(
   customConfig: unknown,
): QuickReply[] {
   return parseQuickReplies(asConfigObject(customConfig)[QUICK_REPLIES_KEY]);
}

/**
 * Settings-PUT validation for the quickReplies key, in the
 * same shape as the other customConfig validators: an absent
 * key is fine; a present one must be an array of well-formed
 * replies within the caps.
 */
export function validateQuickRepliesInConfig(
   customConfig: unknown,
): { ok: true } | { ok: false; message: string } {
   const raw = asConfigObject(customConfig)[QUICK_REPLIES_KEY];
   if (raw === undefined || raw === null) return { ok: true };
   if (!Array.isArray(raw)) {
      return { ok: false, message: `${QUICK_REPLIES_KEY} must be an array.` };
   }
   if (raw.length > MAX_QUICK_REPLIES) {
      return {
         ok: false,
         message: `At most ${MAX_QUICK_REPLIES} quick replies are allowed.`,
      };
   }
   const seen = new Set<string>();
   for (const entry of raw) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
         return { ok: false, message: "Each quick reply must be an object." };
      }
      const e = entry as Record<string, unknown>;
      if (typeof e.id !== "string" || e.id.trim() === "") {
         return { ok: false, message: "Each quick reply needs an id." };
      }
      if (seen.has(e.id)) {
         return {
            ok: false,
            message: "Quick reply ids must be unique.",
         };
      }
      seen.add(e.id);
      if (
         typeof e.text !== "string" ||
         e.text.trim() === "" ||
         e.text.length > QUICK_REPLY_TEXT_MAX
      ) {
         return {
            ok: false,
            message: `Each quick reply needs text of at most ${QUICK_REPLY_TEXT_MAX} characters.`,
         };
      }
      if (
         e.title !== undefined &&
         (typeof e.title !== "string" ||
            e.title.length > QUICK_REPLY_TITLE_MAX)
      ) {
         return {
            ok: false,
            message: `Quick reply titles are limited to ${QUICK_REPLY_TITLE_MAX} characters.`,
         };
      }
   }
   return { ok: true };
}

/** Validate one create/update payload from the API. */
export function validateQuickReplyInput(input: {
   title?: unknown;
   text?: unknown;
}): { ok: true; title: string; text: string } | { ok: false; message: string } {
   const text = typeof input.text === "string" ? input.text.trim() : "";
   if (!text) {
      return { ok: false, message: "Reply text is required." };
   }
   if (text.length > QUICK_REPLY_TEXT_MAX) {
      return {
         ok: false,
         message: `Reply text is limited to ${QUICK_REPLY_TEXT_MAX} characters.`,
      };
   }
   const title =
      typeof input.title === "string" ? input.title.trim() : "";
   if (title.length > QUICK_REPLY_TITLE_MAX) {
      return {
         ok: false,
         message: `Reply title is limited to ${QUICK_REPLY_TITLE_MAX} characters.`,
      };
   }
   return { ok: true, title, text };
}

/** Server-side id, same scheme the device-local store used. */
export function makeQuickReplyId(): string {
   return `qr_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
}
