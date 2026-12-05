import { describe, it, expect } from "vitest";
import {
   configuredCanonicalOrigin,
   evaluateOrigin,
   isMutatingMethod,
} from "../src/lib/originGuard";

/**
 * Phase E3 (L5): the Origin/Referer CSRF backstop evaluated in
 * middleware for every mutating /api/* request. The rules and
 * the reasoning (incl. why a request with neither header is
 * allowed) live in src/lib/originGuard.ts.
 */
const REQ = "https://pos.example.com";

describe("evaluateOrigin — Origin header", () => {
   it("accepts an exact same-origin Origin", () => {
      expect(evaluateOrigin({ origin: REQ, requestOrigins: [REQ] })).toEqual({ ok: true });
   });

   it("accepts the configured canonical origin behind a proxy (request origin differs)", () => {
      expect(
         evaluateOrigin({
            origin: "https://pos.example.com",
            requestOrigins: ["http://internal:3000"],
            canonicalOrigin: "https://pos.example.com",
         }),
      ).toEqual({ ok: true });
   });

   it("rejects a cross-origin Origin", () => {
      expect(evaluateOrigin({ origin: "https://evil.com", requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "origin-mismatch",
      });
   });

   it("rejects subdomain and look-alike host spoofs", () => {
      expect(evaluateOrigin({ origin: "https://evil-pos.example.com", requestOrigins: [REQ] }).ok).toBe(false);
      expect(evaluateOrigin({ origin: "https://pos.example.com.evil.com", requestOrigins: [REQ] }).ok).toBe(false);
      expect(evaluateOrigin({ origin: "https://pos-example.com", requestOrigins: [REQ] }).ok).toBe(false);
   });

   it("rejects scheme downgrades and port changes", () => {
      expect(evaluateOrigin({ origin: "http://pos.example.com", requestOrigins: [REQ] }).ok).toBe(false);
      expect(evaluateOrigin({ origin: "https://pos.example.com:8443", requestOrigins: [REQ] }).ok).toBe(false);
   });

   it("rejects the opaque-origin literal 'null'", () => {
      expect(evaluateOrigin({ origin: "null", requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "origin-malformed",
      });
   });

   it("rejects malformed Origin values", () => {
      for (const bad of [":::", "https://", "not a url", "https://pos.example.com/path", "https://pos.example.com/", "https://user:pass@pos.example.com"]) {
         expect(evaluateOrigin({ origin: bad, requestOrigins: [REQ] }), bad).toEqual({
            ok: false,
            reason: "origin-malformed",
         });
      }
   });

   it("rejects an Origin carrying an explicit default port (not a browser serialization)", () => {
      // A browser's Origin header never spells out the default
      // port — the serialized origin omits it — so a raw header
      // of https://host:443 differs from its parsed origin and
      // is treated as malformed by the strict equality rule.
      expect(
         evaluateOrigin({ origin: "https://pos.example.com:443", requestOrigins: [REQ] }).ok,
      ).toBe(false);
   });
});

describe("evaluateOrigin — dual request-origin derivation", () => {
   it("accepts the Host-derived origin when nextUrl normalized it differently (127.0.0.1 vs localhost)", () => {
      // Found in live QA: Next resolves 127.0.0.1 to "localhost"
      // in nextUrl, but the browser's Origin names 127.0.0.1 —
      // middleware passes both derivations, so either matches.
      expect(
         evaluateOrigin({
            origin: "http://127.0.0.1:3000",
            requestOrigins: ["http://localhost:3000", "http://127.0.0.1:3000"],
         }),
      ).toEqual({ ok: true });
      expect(
         evaluateOrigin({
            origin: "http://localhost:3000",
            requestOrigins: ["http://localhost:3000", "http://127.0.0.1:3000"],
         }),
      ).toEqual({ ok: true });
      // A third host still matches neither derivation.
      expect(
         evaluateOrigin({
            origin: "http://evil:3000",
            requestOrigins: ["http://localhost:3000", "http://127.0.0.1:3000"],
         }).ok,
      ).toBe(false);
   });
});

describe("evaluateOrigin — Referer fallback (Origin absent)", () => {
   it("accepts a same-origin Referer (full URL with path)", () => {
      expect(
         evaluateOrigin({ origin: null, referer: "https://pos.example.com/admin/order?x=1", requestOrigins: [REQ] }),
      ).toEqual({ ok: true });
   });

   it("rejects a cross-origin Referer", () => {
      expect(
         evaluateOrigin({ origin: null, referer: "https://evil.com/admin/order", requestOrigins: [REQ] }),
      ).toEqual({ ok: false, reason: "referer-mismatch" });
   });

   it("rejects a malformed Referer instead of ignoring it", () => {
      expect(evaluateOrigin({ origin: null, referer: "::::", requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "referer-malformed",
      });
   });

   it("prefers Origin when both headers are present", () => {
      expect(
         evaluateOrigin({ origin: "https://evil.com", referer: "https://pos.example.com/x", requestOrigins: [REQ] }).ok,
      ).toBe(false);
      expect(
         evaluateOrigin({ origin: REQ, referer: "https://evil.com/x", requestOrigins: [REQ] }).ok,
      ).toBe(true);
   });
});

describe("evaluateOrigin — no headers", () => {
   it("allows a request with neither Origin nor Referer (non-browser client)", () => {
      expect(evaluateOrigin({ origin: null, referer: null, requestOrigins: [REQ] })).toEqual({ ok: true });
      expect(evaluateOrigin({ requestOrigins: [REQ] })).toEqual({ ok: true });
   });
});

describe("configuredCanonicalOrigin", () => {
   it("normalizes a configured URL to its serialized origin", () => {
      expect(configuredCanonicalOrigin({ APP_ORIGIN: "https://pos.example.com/some/path" })).toBe(
         "https://pos.example.com",
      );
   });

   it("returns null when unset, blank, or malformed", () => {
      expect(configuredCanonicalOrigin({})).toBeNull();
      expect(configuredCanonicalOrigin({ APP_ORIGIN: "  " })).toBeNull();
      expect(configuredCanonicalOrigin({ APP_ORIGIN: "not a url" })).toBeNull();
   });
});

describe("isMutatingMethod", () => {
   it("covers POST/PUT/PATCH/DELETE and nothing else", () => {
      for (const m of ["POST", "PUT", "PATCH", "DELETE", "post"]) expect(isMutatingMethod(m)).toBe(true);
      for (const m of ["GET", "HEAD", "OPTIONS"]) expect(isMutatingMethod(m)).toBe(false);
   });
});

describe("Phase E3 verification — header edge cases", () => {
   it("1. rejects an explicitly present but empty (or whitespace) Origin", () => {
      expect(evaluateOrigin({ origin: "", requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "origin-malformed",
      });
      expect(evaluateOrigin({ origin: "   ", requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "origin-malformed",
      });
      // An empty Origin is not "absent": a valid Referer cannot rescue it.
      expect(
         evaluateOrigin({ origin: "", referer: `${REQ}/admin`, requestOrigins: [REQ] }).ok,
      ).toBe(false);
   });

   it("2. rejects multiple / comma-separated Origin values", () => {
      for (const bad of [
         `${REQ}, ${REQ}`,
         `${REQ},https://evil.com`,
         `https://evil.com, ${REQ}`,
      ]) {
         expect(evaluateOrigin({ origin: bad, requestOrigins: [REQ] }), bad).toEqual({
            ok: false,
            reason: "origin-malformed",
         });
      }
   });

   it("3. an invalid APP_ORIGIN never becomes a trusted origin", () => {
      for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "*", "null", "https://"]) {
         expect(configuredCanonicalOrigin({ APP_ORIGIN: bad }), bad).toBeNull();
      }
      // And with no canonical origin configured, only the
      // request's own origins are trusted (nothing widened).
      expect(
         evaluateOrigin({ origin: "https://evil.com", requestOrigins: [REQ], canonicalOrigin: configuredCanonicalOrigin({ APP_ORIGIN: "file:///x" }) }).ok,
      ).toBe(false);
   });

   it("4. an invalid Origin is not rescued by a valid Referer", () => {
      const referer = `${REQ}/admin/order`;
      expect(evaluateOrigin({ origin: "https://evil.com", referer, requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "origin-mismatch",
      });
      expect(evaluateOrigin({ origin: "null", referer, requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "origin-malformed",
      });
      expect(evaluateOrigin({ origin: "::::", referer, requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "origin-malformed",
      });
   });

   it("5. rejects duplicate or malformed Referer values", () => {
      // Duplicated headers arrive joined with ", " (Headers API).
      expect(
         evaluateOrigin({ origin: null, referer: `${REQ}/a, ${REQ}/a`, requestOrigins: [REQ] }),
      ).toEqual({ ok: false, reason: "referer-malformed" });
      expect(
         evaluateOrigin({ origin: null, referer: `${REQ}/a,https://evil.com/b`, requestOrigins: [REQ] }),
      ).toEqual({ ok: false, reason: "referer-malformed" });
      // Present but empty / whitespace is malformed, not absent.
      expect(evaluateOrigin({ origin: null, referer: "", requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "referer-malformed",
      });
      expect(evaluateOrigin({ origin: null, referer: "  ", requestOrigins: [REQ] })).toEqual({
         ok: false,
         reason: "referer-malformed",
      });
      // A legitimate comma inside one URL's path is not a duplicate.
      expect(
         evaluateOrigin({ origin: null, referer: `${REQ}/reports/a,b`, requestOrigins: [REQ] }),
      ).toEqual({ ok: true });
   });

   it("6. valid same-origin and APP_ORIGIN proxy deployments still work", () => {
      expect(evaluateOrigin({ origin: REQ, requestOrigins: [REQ] })).toEqual({ ok: true });
      expect(
         evaluateOrigin({
            origin: REQ,
            requestOrigins: ["http://internal:3000"],
            canonicalOrigin: configuredCanonicalOrigin({ APP_ORIGIN: REQ }),
         }),
      ).toEqual({ ok: true });
      expect(
         evaluateOrigin({ origin: null, referer: `${REQ}/admin/dashboard`, requestOrigins: [REQ] }),
      ).toEqual({ ok: true });
      expect(evaluateOrigin({ origin: null, referer: null, requestOrigins: [REQ] })).toEqual({ ok: true });
   });
});
