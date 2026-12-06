import type { QuickReply } from "./quickReplies";

/**
 * Slash Quick Replies trigger — pure helpers shared by the
 * Chat composer (src/Pages/admin/Chat/Writing.tsx).
 *
 * Typing "/" at the start of a message or after whitespace
 * opens Quick Reply suggestions; the text typed after it is
 * the filter query. These helpers decide, from the text in
 * front of the caret, whether a slash token is active, and
 * apply the one reply filter both suggestion surfaces use.
 */

export interface SlashToken {
   /** Text after the "/" (the filter query, possibly empty). */
   query: string;
   /** Characters the token occupies, including the "/". */
   tokenLength: number;
}

/**
 * Detect an active slash token at the end of `textBeforeCaret`
 * — the caret's text-node content up to the caret.
 *
 * The token is the trailing run of non-whitespace characters.
 * It is a slash token ONLY when that run starts with "/",
 * which by construction means the "/" sits at the start of
 * the node or immediately after whitespace. (In the
 * contentEditable composer a fresh line starts a new text
 * node, so node start is the line-start boundary.)
 *
 * Ordinary words ("say/there" — the run starts with "s"),
 * URLs ("https://…" — the run starts with "h") and email
 * fragments never start with "/", so they never trigger.
 */
export function detectSlashToken(textBeforeCaret: string): SlashToken | null {
   const match = /\S+$/.exec(textBeforeCaret);
   if (!match) return null;
   const token = match[0];
   if (!token.startsWith("/")) return null;
   return { query: token.slice(1), tokenLength: token.length };
}

/**
 * The Quick Replies filter — case-insensitive substring on
 * title or text; an empty query returns the full list. Used
 * identically by the ⚡ popover and the slash suggestions so
 * both surfaces always agree.
 */
export function filterQuickReplies(
   replies: QuickReply[],
   query: string,
): QuickReply[] {
   const norm = query.trim().toLowerCase();
   if (!norm) return replies;
   return replies.filter(
      (q) =>
         q.title.toLowerCase().includes(norm) ||
         q.text.toLowerCase().includes(norm),
   );
}
