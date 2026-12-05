import DOMPurify from "isomorphic-dompurify";

/**
 * Checks whether a given string contains HTML tags.
 */
export function isHtmlContent(content?: string | null): boolean {
   if (!content || typeof content !== "string") return false;
   // Match standard HTML tag patterns (e.g., <p>, </h1>, <br/>, <span style=...>)
   return /<\/?[a-z][a-z0-9]*\b[^>]*>/i.test(content);
}

/**
 * Determines whether the description has meaningful content.
 * Returns true if empty, null, undefined, whitespace-only, or composed solely of empty HTML tags (e.g. <p></p>, <p><br></p>).
 */
export function isDescriptionEmpty(content?: string | null): boolean {
   if (!content || typeof content !== "string") return true;
   const trimmed = content.trim();
   if (!trimmed) return true;

   if (isHtmlContent(trimmed)) {
      // If there are media elements (images, etc.), consider it not empty
      if (/<(img|svg|iframe|video|audio)\b[^>]*>/i.test(trimmed)) {
         return false;
      }
      // Strip tags, html entities like &nbsp;, and whitespace
      const stripped = trimmed
         .replace(/<[^>]+>/g, "")
         .replace(/&nbsp;/gi, " ")
         .replace(/&#160;/gi, " ")
         .trim();
      return stripped.length === 0;
   }

   return false;
}

/**
 * The one strict sanitizer configuration, shared verbatim by the
 * server and the browser (Phase E2, L2). isomorphic-dompurify
 * resolves to plain DOMPurify in the browser and to a
 * jsdom-backed DOMPurify on the server, so both environments
 * run the same engine with this same allowlist — there is no
 * separate, weaker server-side path anymore.
 */
export const SANITIZE_CONFIG = {
   ALLOWED_TAGS: [
      "p",
      "br",
      "strong",
      "b",
      "em",
      "i",
      "u",
      "s",
      "strike",
      "del",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "ul",
      "ol",
      "li",
      "a",
      "span",
      "div",
      "blockquote",
      "code",
      "pre",
      "hr",
      "img",
   ],
   ALLOWED_ATTR: [
      "href",
      "target",
      "rel",
      "class",
      "style",
      "src",
      "alt",
      "title",
      "width",
      "height",
   ],
   ALLOWED_URI_REGEXP:
      /^(?:(?:(?:f|ht)tps?|mailto|tel):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
   FORBID_TAGS: [
      "script",
      "style",
      "iframe",
      "object",
      "embed",
      "form",
      "input",
      "button",
      "textarea",
      "select",
   ],
   FORBID_ATTR: [
      "onerror",
      "onload",
      "onclick",
      "onmouseover",
      "onfocus",
      "onblur",
      "onkeydown",
      "onkeyup",
   ],
};

// Ensure external links open safely in a new tab. The hook is
// registered exactly once, at module load, on the shared
// instance — the previous browser-only implementation re-added
// it on every sanitizeHtml() call, stacking duplicates over
// the life of the page. The hook is stateless, so sharing the
// instance across requests on the server leaks nothing between
// them, and isomorphic-dompurify keeps a single jsdom window
// per process rather than one per call.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
   if (node.tagName === "A" && node.hasAttribute("href")) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
   }
});

/**
 * Sanitizes an HTML string using DOMPurify with safe allowed
 * tags and attributes. Runs the identical engine and
 * configuration in browser and server environments
 * (isomorphic-dompurify), so server-rendered output is held to
 * exactly the same standard as client-rendered output.
 */
export function sanitizeHtml(rawHtml?: string | null): string {
   if (!rawHtml || typeof rawHtml !== "string") return "";
   return DOMPurify.sanitize(rawHtml, SANITIZE_CONFIG);
}
