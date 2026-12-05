/**
 * Centralized Origin validation for state-mutating API requests
 * (Phase E3, L5 — a CSRF backstop for the cookie-authenticated
 * API).
 *
 * Why this exists: the API authenticates with the `devx_token`
 * cookie (SameSite=Lax). Lax already blocks cross-site POST
 * cookies in modern browsers, but it is a single layer and does
 * not cover every navigation/client edge; an explicit Origin
 * check is the standard second layer (OWASP CSRF cheat sheet).
 * No CSRF tokens are introduced — the app has no form posts,
 * only same-origin fetch calls from its own pages.
 *
 * Rules (evaluated in src/middleware.ts for every mutating
 * /api/* request):
 *  - Origin present: it must be a well-formed serialized origin
 *    (browsers send exactly `scheme://host[:port]`; the literal
 *    "null" sent for opaque origins is rejected) and must equal
 *    the request's own origin or the configured canonical
 *    origin (APP_ORIGIN, below).
 *  - Origin absent, Referer present: the Referer's origin must
 *    match under the same rules (Referer legitimately carries a
 *    path, so only its origin is compared). A malformed Referer
 *    is rejected rather than ignored.
 *  - Both absent: allowed. A browser performing a fetch/XHR or
 *    form mutation ALWAYS sends Origin, so a request with
 *    neither header is not a browser request and cannot be a
 *    CSRF attempt — this keeps non-browser clients (server-side
 *    tooling, scripts, health checks) working without an
 *    exemption list.
 *
 * The request's own origin is derived two ways and either is
 * accepted: the origin of the request URL as Next resolves it,
 * and the origin of the Host header the request was addressed
 * to. Both describe THIS server — Next normalizes some hosts
 * (it resolves 127.0.0.1 to "localhost" in nextUrl), while a
 * browser's Origin always names the host it actually addressed,
 * so accepting only one derivation would falsely reject
 * legitimate same-origin traffic. Using the Host for this
 * equality check is safe against CSRF: the browser sets Host
 * from the URL it is fetching (the victim site) and Origin
 * from the initiating site, so a cross-site request still
 * mismatches. APP_ORIGIN exists for deployments behind a proxy
 * that rewrites the Host: set it to the public origin (e.g.
 * https://pos.example.com) and it is accepted in addition.
 * Origins are compared as serialized origins — scheme, host
 * and port must all match exactly, so subdomains, scheme
 * downgrades and port changes are rejected.
 *
 * There are deliberately NO per-route exemptions: the audit for
 * this phase found no webhook receivers, no server actions, and
 * no legitimate cross-origin callers of this API — every
 * consumer is the same-origin browser app or a non-browser
 * client covered by the both-absent rule.
 */

export const MUTATING_METHODS: ReadonlySet<string> = new Set([
   "POST",
   "PUT",
   "PATCH",
   "DELETE",
]);

export function isMutatingMethod(method: string): boolean {
   return MUTATING_METHODS.has(method.toUpperCase());
}

/**
 * The configured canonical application origin (APP_ORIGIN),
 * normalized to its serialized origin, or null when unset or
 * malformed (a malformed value is ignored rather than breaking
 * every mutation — the request-origin rule still applies).
 */
export function configuredCanonicalOrigin(
   env: Record<string, string | undefined> = process.env,
): string | null {
   const raw = env.APP_ORIGIN?.trim();
   if (!raw) return null;
   try {
      const origin = new URL(raw).origin;
      // Non-http(s) values (file:, data:, javascript:, …) parse
      // to the opaque origin "null" — never let one become a
      // trusted origin string.
      return origin === "null" ? null : origin;
   } catch {
      return null;
   }
}

export interface OriginCheckInput {
   /** Origin header value, if any. */
   origin?: string | null;
   /** Referer header value, if any. */
   referer?: string | null;
   /**
    * The request's own serialized origin(s) — every derivation
    * that names this server (see the module doc). A candidate
    * matching ANY of them (or the canonical origin) is accepted.
    */
   requestOrigins: string[];
   /** Configured canonical origin, if any (see configuredCanonicalOrigin). */
   canonicalOrigin?: string | null;
}

export interface OriginVerdict {
   ok: boolean;
   /** Machine-stable reason when rejected (for logs/tests, not shown to users). */
   reason?: "origin-mismatch" | "origin-malformed" | "referer-mismatch" | "referer-malformed";
}

function isAcceptedOrigin(candidate: string, input: OriginCheckInput): boolean {
   if (input.requestOrigins.includes(candidate)) return true;
   if (input.canonicalOrigin && candidate === input.canonicalOrigin) return true;
   return false;
}

/**
 * Evaluate the Origin/Referer headers of a mutating request.
 * Pure and Edge-safe (URL only) so it can run in middleware and
 * be unit-tested without a request object.
 */
export function evaluateOrigin(input: OriginCheckInput): OriginVerdict {
   // Header PRESENCE is what counts, not truthiness: a header
   // that is present but empty (or whitespace) is not the same
   // as an absent header — no browser sends an empty Origin or
   // Referer, so a present-but-empty value is malformed, never
   // silently treated as "no header" (Phase E3 verification).
   if (input.origin != null) {
      const origin = input.origin.trim();
      if (!origin) return { ok: false, reason: "origin-malformed" };
      // The literal "null" is what browsers send for an opaque
      // origin (sandboxed iframe, redirect chain, data: page) —
      // never a legitimate caller of this API.
      if (origin === "null") return { ok: false, reason: "origin-malformed" };
      let parsed: URL;
      try {
         parsed = new URL(origin);
      } catch {
         return { ok: false, reason: "origin-malformed" };
      }
      // A serialized Origin header is exactly scheme://host[:port]
      // — anything else (path, query, trailing slash, credentials,
      // or comma-joined duplicate values) is not a browser-sent
      // Origin and is rejected as malformed.
      if (parsed.origin !== origin) return { ok: false, reason: "origin-malformed" };
      return isAcceptedOrigin(parsed.origin, input)
         ? { ok: true }
         : { ok: false, reason: "origin-mismatch" };
   }

   if (input.referer != null) {
      const referer = input.referer.trim();
      if (!referer) return { ok: false, reason: "referer-malformed" };
      // Duplicate Referer headers reach us joined with ", " by
      // the Headers API, which embeds a second absolute URL in
      // the value. A single genuine Referer never contains that
      // pattern (a comma inside one URL's path is not followed
      // by a scheme), so its presence means a duplicated or
      // spoofed header — reject rather than parse around it.
      if (/,\s*https?:\/\//i.test(referer)) {
         return { ok: false, reason: "referer-malformed" };
      }
      let parsed: URL;
      try {
         parsed = new URL(referer);
      } catch {
         return { ok: false, reason: "referer-malformed" };
      }
      // Referer carries a full URL; only its origin is compared.
      return isAcceptedOrigin(parsed.origin, input)
         ? { ok: true }
         : { ok: false, reason: "referer-mismatch" };
   }

   // Neither header: not a browser request (browsers always send
   // Origin on mutations), so it cannot be a CSRF attempt.
   return { ok: true };
}
