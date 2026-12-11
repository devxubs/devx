/**
 * Configuration-bound connection verification (Batch 2) —
 * SERVER-SIDE ONLY.
 *
 * A successful Test Connection stores an HMAC-SHA256
 * fingerprint of the exact effective configuration that was
 * tested (provider, credential source, every credential value,
 * normalized base URL — store/package/user ids are credential
 * values, so they are included). Verification is current only
 * while the fingerprint of the CURRENT effective configuration
 * matches the stored one, so environment-variable changes,
 * DB<->env source flips and base-URL changes all invalidate
 * stale verification without any hook into those paths.
 *
 * Key rules mirror COURIER_ENCRYPTION_KEY: dedicated
 * COURIER_VERIFICATION_HMAC_KEY, strict canonical base64,
 * exactly 32 bytes. NEVER plain SHA-256 (offline dictionary
 * attack on low-entropy fields), NEVER a fallback to the
 * encryption key. Missing/invalid key fails closed: no
 * fingerprint can be produced and nothing is verified.
 *
 * The fingerprint itself is a derived secret: it must never
 * appear in API responses, UI, audit entries or logs. Only the
 * derived boolean may leave the server.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { checkCourierKey } from "./crypto";
import type { CourierProviderId } from "./config";

type EnvLike = Record<string, string | undefined>;

export type VerificationKeyState = "ok" | "missing" | "invalid";

export function verificationHmacKeyState(
   env: EnvLike = process.env,
): VerificationKeyState {
   return checkCourierKey(env.COURIER_VERIFICATION_HMAC_KEY).state;
}

function normalizeBaseUrl(value: string): string {
   return value.trim().replace(/\/+$/, "");
}

/**
 * Fingerprint of one effective configuration, or null when the
 * HMAC key is missing/invalid (fail closed). `config` is the
 * typed resolved config; every field except baseUrl is a
 * credential/configuration value and is bound into the HMAC in
 * sorted-key order. Values are trimmed exactly as the resolver
 * trims them, so whitespace-only edits preserve verification.
 */
export function computeVerificationFingerprint(
   provider: CourierProviderId,
   source: "database" | "environment",
   config: Record<string, unknown>,
   env: EnvLike = process.env,
): string | null {
   const check = checkCourierKey(env.COURIER_VERIFICATION_HMAC_KEY);
   if (check.state !== "ok") return null;
   const entries = Object.keys(config)
      .filter((key) => key !== "baseUrl")
      .sort()
      .map((key) => [key, String(config[key] ?? "").trim()]);
   const canonical = JSON.stringify({
      v: 1,
      provider,
      source,
      baseUrl: normalizeBaseUrl(String(config.baseUrl ?? "")),
      entries,
   });
   return createHmac("sha256", check.key)
      .update(canonical)
      .digest("hex");
}

/**
 * Derived verification: the last test passed AND its stored
 * fingerprint matches the current configuration fingerprint.
 * Legacy rows (null fingerprint) and a missing/invalid HMAC
 * key (null current fingerprint) are never verified.
 */
export function isVerificationCurrent(
   stored: {
      lastTestOk?: boolean | null;
      lastTestFingerprint?: string | null;
   } | null | undefined,
   currentFingerprint: string | null,
): boolean {
   if (!stored || stored.lastTestOk !== true) return false;
   if (!stored.lastTestFingerprint || !currentFingerprint) return false;
   const a = Buffer.from(stored.lastTestFingerprint);
   const b = Buffer.from(currentFingerprint);
   return a.length === b.length && timingSafeEqual(a, b);
}
