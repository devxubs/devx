import { describe, it, expect } from "vitest";
import { sanitizeHtml, SANITIZE_CONFIG } from "../src/lib/sanitizeHtml";

/**
 * Phase E2 (L2): server-side sanitization. Vitest runs in a
 * Node environment — `window` is undefined — so
 * isomorphic-dompurify loads its jsdom-backed server build and
 * every assertion below exercises exactly the code path Next.js
 * SSR uses. Before E2 the server path was a regex fallback that
 * stripped <script> and on*= attributes but let javascript:
 * URLs, iframe/srcdoc, object/embed and SVG/MathML payloads
 * through; several tests here fail against that old fallback by
 * design.
 */
describe("sanitizeHtml — server (SSR) path", () => {
   it("runs in the server environment (no window)", () => {
      expect(typeof window).toBe("undefined");
   });

   it("removes javascript: and other dangerous URI schemes", () => {
      expect(sanitizeHtml(`<a href="javascript:alert(1)">x</a>`)).not.toContain("javascript:");
      expect(sanitizeHtml(`<a href="JaVaScRiPt:alert(1)">x</a>`)).not.toContain("alert");
      expect(sanitizeHtml(`<a href="vbscript:msgbox(1)">x</a>`)).not.toContain("vbscript:");
      expect(sanitizeHtml(`<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>`)).not.toContain("data:text/html");
      expect(sanitizeHtml(`<a href=" java\tscript:alert(1)">x</a>`)).not.toContain("script:");
   });

   it("strips event-handler attributes", () => {
      const out = sanitizeHtml(
         `<p onclick="alert(1)">a</p><img src="https://e.com/i.png" onerror="alert(2)"><a href="https://e.com" onmouseover="alert(3)">b</a>`
      );
      expect(out).not.toContain("onclick");
      expect(out).not.toContain("onerror");
      expect(out).not.toContain("onmouseover");
      expect(out).not.toContain("alert");
   });

   it("removes iframe (including srcdoc), object and embed", () => {
      const out = sanitizeHtml(
         `<iframe srcdoc="<script>alert(1)</script>"></iframe><object data="x.swf"></object><embed src="x.swf"><p>ok</p>`
      );
      expect(out).not.toContain("<iframe");
      expect(out).not.toContain("srcdoc");
      expect(out).not.toContain("<object");
      expect(out).not.toContain("<embed");
      expect(out).toContain("<p>ok</p>");
   });

   it("removes SVG and MathML payloads", () => {
      const out = sanitizeHtml(
         `<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg><math><mi//xlink:href="data:x,<script>alert(4)</script>"></mi></math><svg><animate onbegin="alert(5)"></animate></svg><p>ok</p>`
      );
      expect(out).not.toContain("<svg");
      expect(out).not.toContain("<math");
      expect(out).not.toContain("javascript:");
      expect(out).not.toContain("onbegin");
      expect(out).toContain("<p>ok</p>");
   });

   it("neutralizes script and malformed / nested markup", () => {
      expect(sanitizeHtml(`<script>alert(1)</script><p>ok</p>`)).not.toContain("<script");
      expect(sanitizeHtml(`<<script>script>alert(1)<</script>/script>`)).not.toContain("<script");
      expect(sanitizeHtml(`<scr<script>ipt>alert(1)</script>`)).not.toContain("<script");
      const repaired = sanitizeHtml(`<p><strong>bold`);
      expect(repaired).toContain("<strong>bold</strong>");
      const nested = sanitizeHtml(`<a href="https://e.com">one<a href="javascript:alert(1)">two</a></a>`);
      expect(nested).not.toContain("javascript:");
   });

   it("preserves legitimate rich-text formatting and safe links", () => {
      const input =
         `<h2>Title</h2><p>Some <strong>bold</strong>, <em>italic</em> and <u>underlined</u> text.</p>` +
         `<ul><li>one</li><li>two</li></ul><blockquote>quote</blockquote><pre><code>const x = 1;</code></pre>` +
         `<p><a href="https://example.com/page">external</a> <a href="mailto:a@b.com">mail</a> <a href="/admin/order">relative</a></p>` +
         `<img src="https://e.com/i.png" alt="pic" width="100">`;
      const out = sanitizeHtml(input);
      for (const fragment of [
         "<h2>Title</h2>",
         "<strong>bold</strong>",
         "<em>italic</em>",
         "<u>underlined</u>",
         "<li>one</li>",
         "<blockquote>quote</blockquote>",
         "<code>const x = 1;</code>",
         `href="https://example.com/page"`,
         `href="mailto:a@b.com"`,
         `href="/admin/order"`,
         `src="https://e.com/i.png"`,
         `alt="pic"`,
      ]) {
         expect(out).toContain(fragment);
      }
      // The link hook applies on the server exactly as in the browser.
      expect(out).toContain(`target="_blank"`);
      expect(out).toContain(`rel="noopener noreferrer"`);
   });

   it("is deterministic across repeated calls (no hook stacking or state leakage)", () => {
      const input = `<p><a href="https://e.com">x</a></p>`;
      const first = sanitizeHtml(input);
      for (let i = 0; i < 25; i++) sanitizeHtml(`<p onclick="x()">filler ${i}</p>`);
      expect(sanitizeHtml(input)).toBe(first);
   });

   it("returns an empty string for empty / non-string input", () => {
      expect(sanitizeHtml("")).toBe("");
      expect(sanitizeHtml(null)).toBe("");
      expect(sanitizeHtml(undefined)).toBe("");
   });
});

describe("SANITIZE_CONFIG — the single shared allowlist", () => {
   it("matches the strict lists the browser path always used", () => {
      expect(SANITIZE_CONFIG.ALLOWED_TAGS).toEqual([
         "p", "br", "strong", "b", "em", "i", "u", "s", "strike", "del",
         "h1", "h2", "h3", "h4", "h5", "h6",
         "ul", "ol", "li", "a", "span", "div", "blockquote", "code", "pre", "hr", "img",
      ]);
      expect(SANITIZE_CONFIG.ALLOWED_ATTR).toEqual([
         "href", "target", "rel", "class", "style", "src", "alt", "title", "width", "height",
      ]);
      expect(SANITIZE_CONFIG.FORBID_TAGS).toEqual([
         "script", "style", "iframe", "object", "embed", "form", "input", "button", "textarea", "select",
      ]);
      expect(SANITIZE_CONFIG.FORBID_ATTR).toEqual([
         "onerror", "onload", "onclick", "onmouseover", "onfocus", "onblur", "onkeydown", "onkeyup",
      ]);
      // No tag outside the allowlist can sneak in via the config:
      // form controls and active content stay forbidden.
      for (const tag of ["script", "iframe", "object", "embed", "svg", "math", "form"]) {
         expect(SANITIZE_CONFIG.ALLOWED_TAGS).not.toContain(tag);
      }
   });
});
