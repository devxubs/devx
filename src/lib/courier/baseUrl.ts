/**
 * Courier API base URL policy (Phase 2) — SERVER-SIDE ONLY.
 *
 * A provider base URL is trusted only when it names an official
 * provider host over HTTPS with an allowed path. This is an
 * exact-host ALLOWLIST, not a format check: arbitrary "custom"
 * provider URLs do not exist in this system. If a provider
 * officially moves domains, the fix is a code change to this
 * allowlist — never a settings entry.
 *
 * The same validation applies to base URLs from EVERY source:
 * the CourierCredential database payload and the STEADFAST_BASE_URL
 * / PATHAO_BASE_URL environment overrides. Env is not a bypass.
 *
 * Rejected outright: non-HTTPS schemes, unapproved hostnames,
 * URL username/password, query strings, fragments, explicit
 * ports other than 443, IP literals, localhost, and any path
 * outside the provider's allowed prefix.
 */
import { isIP } from "net";
import type { CourierProviderId } from "./config";

interface TrustedBaseSpec {
   hosts: string[];
   /** Normalized allowed paths (no trailing slash; "" = host root). */
   allowedPaths: string[];
}

const TRUSTED_BASES: Record<CourierProviderId, TrustedBaseSpec> = {
   steadfast: {
      hosts: ["portal.packzy.com"],
      allowedPaths: ["/api/v1"],
   },
   pathao: {
      hosts: ["api-hermes.pathao.com", "courier-api-sandbox.pathao.com"],
      allowedPaths: [""],
   },
   redx: {
      // Official REDX OpenAPI hosts (production + sandbox).
      hosts: ["openapi.redx.com.bd", "sandbox.redx.com.bd"],
      allowedPaths: ["/v1.0.0-beta"],
   },
   ecourier: {
      // Official v5.5 hosts (live + sandbox), base path /api.
      hosts: ["backoffice.ecourier.com.bd", "staging.ecourier.com.bd"],
      allowedPaths: ["/api"],
   },
   taratari: {
      // Official docs host only (no sandbox documented),
      // base path /api/v1. Exact host — subdomains rejected.
      hosts: ["taratariexpress.com.bd"],
      allowedPaths: ["/api/v1"],
   },
};

/** The trusted hosts for a provider (for UI helper text). */
export function trustedCourierHosts(provider: CourierProviderId): string[] {
   return [...TRUSTED_BASES[provider].hosts];
}

export type BaseUrlCheck =
   | { ok: true; url: string }
   | { ok: false; reason: string };

function fail(reason: string): BaseUrlCheck {
   return { ok: false, reason };
}

/**
 * Validate a candidate BASE URL for a provider. On success the
 * normalized URL is returned (no trailing slash).
 */
export function validateCourierBaseUrl(
   provider: CourierProviderId,
   raw: unknown,
): BaseUrlCheck {
   if (typeof raw !== "string" || !raw.trim()) {
      return fail("Base URL is empty.");
   }
   let parsed: URL;
   try {
      parsed = new URL(raw.trim());
   } catch {
      return fail("Base URL is not a valid URL.");
   }
   return checkParsed(provider, parsed, true);
}

/**
 * Validate a full REQUEST URL (base + code-supplied path) for a
 * provider: same origin rules as a base URL; the path must stay
 * under the provider's allowed prefix. Request paths come from
 * provider client code, never from user input — this check is
 * the fail-closed backstop that keeps a bad base URL (or a bad
 * future call site) from reaching an untrusted host.
 */
export function validateCourierRequestUrl(
   provider: CourierProviderId,
   raw: string,
): BaseUrlCheck {
   let parsed: URL;
   try {
      parsed = new URL(raw);
   } catch {
      return fail("Request URL is not a valid URL.");
   }
   return checkParsed(provider, parsed, false);
}

function checkParsed(
   provider: CourierProviderId,
   parsed: URL,
   isBase: boolean,
): BaseUrlCheck {
   const spec = TRUSTED_BASES[provider];
   if (parsed.protocol !== "https:") {
      return fail("Courier API URLs must use HTTPS.");
   }
   if (parsed.username || parsed.password) {
      return fail("Courier API URLs must not contain credentials.");
   }
   // Base URLs never carry a query; request URLs may (REDX
   // charge/area lookups are documented query-parameter GETs).
   // Host + path allowlisting still applies either way, and
   // fragments are always rejected.
   if (parsed.hash || (isBase && parsed.search)) {
      return fail("Courier API URLs must not contain a query string or fragment.");
   }
   if (parsed.port && parsed.port !== "443") {
      return fail("Courier API URLs must not specify a non-standard port.");
   }
   const hostname = parsed.hostname.toLowerCase();
   if (!hostname || isIP(hostname) !== 0) {
      return fail("Courier API URLs must use a provider hostname, not an IP address.");
   }
   if (hostname === "localhost" || hostname.endsWith(".localhost")) {
      return fail("Courier API URLs must not point at localhost.");
   }
   if (!spec.hosts.includes(hostname)) {
      return fail(`"${hostname}" is not an approved ${provider} API host.`);
   }
   const path = parsed.pathname.replace(/\/+$/, "");
   if (isBase) {
      if (!spec.allowedPaths.includes(path)) {
         return fail(`Path "${path || "/"}" is not an approved ${provider} API base path.`);
      }
   } else {
      const allowed = spec.allowedPaths.some(
         (prefix) => path === prefix || path.startsWith(`${prefix}/`),
      );
      if (!allowed) {
         return fail(`Path "${path || "/"}" is outside the approved ${provider} API path.`);
      }
   }
   return {
      ok: true,
      url: `https://${hostname}${path}${isBase ? "" : parsed.search}`,
   };
}

export type CourierEnvironment = "sandbox" | "live" | "unknown";

/**
 * Sandbox/live classification from the effective base URL host
 * only. Known sandbox/staging hosts => "sandbox"; known
 * production hosts => "live"; anything else (untrusted, empty,
 * unparseable) => "unknown" — never guessed. Steadfast and
 * Taratari document no sandbox host, so their only trusted host
 * is live.
 */
const SANDBOX_HOSTS = new Set([
   "courier-api-sandbox.pathao.com",
   "sandbox.redx.com.bd",
   "staging.ecourier.com.bd",
]);
const LIVE_HOSTS = new Set([
   "portal.packzy.com",
   "api-hermes.pathao.com",
   "openapi.redx.com.bd",
   "backoffice.ecourier.com.bd",
   "taratariexpress.com.bd",
]);
export function courierEnvironmentForBaseUrl(raw: unknown): CourierEnvironment {
   if (typeof raw !== "string" || !raw.trim()) return "unknown";
   let host: string;
   try { host = new URL(raw.trim()).hostname.toLowerCase(); } catch { return "unknown"; }
   if (SANDBOX_HOSTS.has(host)) return "sandbox";
   if (LIVE_HOSTS.has(host)) return "live";
   return "unknown";
}

/** Boolean convenience for health reporting. */
export function isCourierBaseUrlTrusted(
   provider: CourierProviderId,
   raw: unknown,
): boolean {
   return validateCourierBaseUrl(provider, raw).ok;
}
