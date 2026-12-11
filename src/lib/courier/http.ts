/**
 * Shared courier HTTP transport (Phase 4, D5 hardening).
 *
 * One injectable implementation for both provider clients: the
 * AbortController timeout spans the response-body read as well as
 * the initial fetch, network/timeout failures become typed
 * CourierApiErrors, and a non-JSON body is an invalid response —
 * never silently treated as data. No provider code should call
 * fetch directly.
 */
import { CourierApiError } from "./errors";

type FetchLike = typeof fetch;

/** Hard caps (Wave A), mirrored in outbound.ts for the real transport. */
export const MAX_COURIER_REQUEST_BODY_BYTES = 64 * 1024;
export const MAX_COURIER_RESPONSE_BODY_BYTES = 1024 * 1024;
const MAX_PROVIDER_MESSAGE_LENGTH = 200;

/** Stored-field caps for untrusted provider response values. */
export const MAX_PROVIDER_STATUS_LENGTH = 100;
export const MAX_CONSIGNMENT_ID_LENGTH = 191;
export const MAX_TRACKING_CODE_LENGTH = 191;
export const MAX_FAILURE_REASON_LENGTH = 500;

/**
 * Cap an untrusted provider string for storage/display: control
 * characters stripped, whitespace collapsed, hard length cap.
 * Returns null for empty/non-string input. Truncation is safe:
 * these fields are display/status mirrors, never keys used for
 * provider lookups beyond the capped consignment id (provider
 * ids beyond 191 chars are not a documented shape and would
 * overflow DB unique columns).
 */
export function capProviderField(value: unknown, max: number): string | null {
   if (typeof value !== "string" && typeof value !== "number") return null;
   const cleaned = String(value)
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
   return cleaned || null;
}

export interface TimedJsonResponse {
   status: number;
   ok: boolean;
   data: unknown;
}

function isAbortError(error: unknown): boolean {
   return (
      typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name?: unknown }).name === "AbortError"
   );
}

export async function fetchJsonWithTimeout(
   provider: string,
   fetchImpl: FetchLike,
   url: string,
   init: RequestInit,
   timeoutMs: number,
): Promise<TimedJsonResponse> {
   if (
      typeof init.body === "string" &&
      new TextEncoder().encode(init.body).length >
         MAX_COURIER_REQUEST_BODY_BYTES
   ) {
      throw new CourierApiError(
         provider,
         null,
         `Outbound ${provider} call blocked: request body exceeds ${MAX_COURIER_REQUEST_BODY_BYTES} bytes.`,
         "invalid_response",
      );
   }
   const controller = new AbortController();
   const timer = setTimeout(() => controller.abort(), timeoutMs);
   let status: number;
   let ok: boolean;
   let text: string;

   try {
      const res = await fetchImpl(url, { ...init, signal: controller.signal });
      status = res.status;
      ok = res.ok;
      text = await res.text();
   } catch (error) {
      const timedOut = isAbortError(error);
      throw new CourierApiError(
         provider,
         null,
         timedOut
            ? `${provider} request timed out after ${timeoutMs} ms.`
            : `${provider} request failed before a response was received (network error).`,
         timedOut ? "timeout" : "network",
      );
   } finally {
      clearTimeout(timer);
   }

   if (
      new TextEncoder().encode(text).length > MAX_COURIER_RESPONSE_BODY_BYTES
   ) {
      throw new CourierApiError(
         provider,
         status,
         `${provider} response exceeded ${MAX_COURIER_RESPONSE_BODY_BYTES} bytes and was rejected.`,
         "invalid_response",
      );
   }
   if (!text) return { status, ok, data: null };
   try {
      return { status, ok, data: JSON.parse(text) as unknown };
   } catch {
      throw new CourierApiError(
         provider,
         status,
         `${provider} returned a non-JSON response.`,
         "invalid_response",
      );
   }
}

/** True for plain JSON objects (not arrays, strings, or null). */
export function isRecord(value: unknown): value is Record<string, any> {
   return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Provider message from a parsed body, sanitized for client/log
 * exposure (Wave A): control characters stripped, URLs and
 * credential-shaped tokens redacted, length capped. Provider
 * payloads are untrusted — they must never echo secrets, tokens
 * or internal URLs back through our API errors.
 */
export function providerMessage(data: unknown): string | null {
   if (!isRecord(data)) return null;
   const message = data.message ?? data.error;
   if (typeof message !== "string" || !message.trim()) return null;
   const sanitized = message
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/https?:\/\/\S+/gi, "[url]")
      // JWT-shaped strings, even when each segment is short.
      .replace(
         /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
         "[redacted]",
      )
      .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
      // Authorization header values, including scheme + credential.
      .replace(
         /["']?\bauthorization["']?\s*[:=]\s*["']?(?:Bearer|Basic|Digest|Token)?\s*[^\s"',}]+["']?/gi,
         "authorization=[redacted]",
      )
      // Labeled credential values of any length, including
      // JSON-quoted forms: "api_key": "value", token=..., secret=...,
      // authorization: ...
      .replace(
         /["']?\b(api[-_ ]?key|secret[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|password|passwd|token|secret|authorization|auth)["']?\s*[:=]\s*["']?[^\s"',}]+["']?/gi,
         "$1=[redacted]",
      )
      .replace(/\b[A-Za-z0-9+/=_-]{32,}\b/g, "[redacted]")
      // Short unlabeled secret-shaped tokens (8-31 chars mixing
      // letters+digits with -/_ or mixed case): a short API key
      // echoed without a label must not survive. Plain words,
      // status slugs and pure numbers are left alone.
      .replace(/\b(?=[A-Za-z0-9_-]{8,31}\b)(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])(?:(?=[A-Za-z0-9_-]*[-_])|(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z]))[A-Za-z0-9_-]+\b/g, "[redacted]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_PROVIDER_MESSAGE_LENGTH);
   return sanitized || null;
}

/** Kind for an HTTP response that reached the provider. */
export function httpErrorKind(
   status: number,
): "provider_rejected" | "http" {
   return status >= 400 && status < 500 && status !== 429
      ? "provider_rejected"
      : "http";
}
