/**
 * Courier credential encryption (Phase 2) — SERVER-SIDE ONLY.
 *
 * AES-256-GCM encryption for the credential payloads stored in
 * the CourierCredential table. The conventions mirror
 * src/lib/totpCrypto.ts (E5) exactly — same versioned format,
 * same IV/tag sizes — but the key is INDEPENDENT:
 * COURIER_ENCRYPTION_KEY, so courier credentials and TOTP
 * secrets rotate separately and a compromise of one key never
 * exposes the other system. There is no plaintext fallback and
 * no borrowing of the TOTP key, ever.
 *
 * Stored format (single string):
 *   v1.<base64 iv>.<base64 authTag>.<base64 ciphertext>
 * A random 12-byte IV is generated per encryption; the GCM auth
 * tag makes any tampering fail decryption.
 *
 * Key rules (owner-approved design corrections, 2026-12-06):
 *  - STRICT canonical base64: base64 alphabet only (no base64url
 *    characters, no whitespace), length a multiple of 4, decodes
 *    to EXACTLY 32 bytes, and re-encoding the decoded bytes must
 *    reproduce the input exactly. Anything else is "invalid".
 *  - A missing key and an invalid key are different states and
 *    are reported differently; neither is ever used.
 *  - Optional COURIER_ENCRYPTION_KEY_PREVIOUS enables rotation:
 *    decryption tries the current key, then the previous one,
 *    and reports which one matched so the caller can re-encrypt
 *    under the current key (compare-and-swap, in credentials.ts).
 *  - Nothing in this module logs key material, plaintext, or
 *    ciphertext.
 */
import crypto from "crypto";

const FORMAT_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

type EnvLike = Record<string, string | undefined>;

export class CourierCryptoError extends Error {
   /** "key-missing" | "key-invalid" | "decrypt-failed" | "malformed" */
   code: string;
   constructor(code: string, message: string) {
      super(message);
      this.name = "CourierCryptoError";
      this.code = code;
   }
}

export type CourierKeyCheck =
   | { state: "ok"; key: Buffer }
   | { state: "missing" }
   | { state: "invalid" };

const CANONICAL_BASE64 =
   /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Strictly validate one candidate key value. Pure — exported for
 * tests and for the status reporting in credentials.ts.
 */
export function checkCourierKey(raw: string | undefined): CourierKeyCheck {
   if (raw === undefined || raw === null || !String(raw).trim()) {
      return { state: "missing" };
   }
   const value = String(raw).trim();
   if (value.length % 4 !== 0 || !CANONICAL_BASE64.test(value)) {
      return { state: "invalid" };
   }
   let decoded: Buffer;
   try {
      decoded = Buffer.from(value, "base64");
   } catch {
      return { state: "invalid" };
   }
   if (decoded.length !== KEY_BYTES) return { state: "invalid" };
   // Canonical round-trip: rejects non-canonical encodings that
   // Node's lenient decoder would otherwise accept (ignored
   // characters, wrong padding bits).
   if (decoded.toString("base64") !== value) return { state: "invalid" };
   return { state: "ok", key: decoded };
}

export interface CourierEncryptionStatus {
   keyConfigured: boolean;
   keyValid: boolean;
   previousKeyConfigured: boolean;
   previousKeyValid: boolean;
}

/** Non-secret key health for the admin credentials API. */
export function getCourierEncryptionStatus(
   env: EnvLike = process.env,
): CourierEncryptionStatus {
   const current = checkCourierKey(env.COURIER_ENCRYPTION_KEY);
   const previous = checkCourierKey(env.COURIER_ENCRYPTION_KEY_PREVIOUS);
   return {
      keyConfigured: current.state !== "missing",
      keyValid: current.state === "ok",
      previousKeyConfigured: previous.state !== "missing",
      previousKeyValid: previous.state === "ok",
   };
}

function currentKey(env: EnvLike): Buffer {
   const check = checkCourierKey(env.COURIER_ENCRYPTION_KEY);
   if (check.state === "missing") {
      throw new CourierCryptoError(
         "key-missing",
         "COURIER_ENCRYPTION_KEY is not set — in-app courier credential storage is unavailable.",
      );
   }
   if (check.state === "invalid") {
      throw new CourierCryptoError(
         "key-invalid",
         "COURIER_ENCRYPTION_KEY is invalid — it must be canonical base64 decoding to exactly 32 bytes.",
      );
   }
   return check.key;
}

function previousKey(env: EnvLike): Buffer | null {
   const check = checkCourierKey(env.COURIER_ENCRYPTION_KEY_PREVIOUS);
   // An invalid previous key is ignored for decryption (and
   // surfaced separately via getCourierEncryptionStatus) — it
   // must never make current-key data unreadable.
   return check.state === "ok" ? check.key : null;
}

/** Encrypt a plaintext payload for storage. Throws CourierCryptoError. */
export function encryptCourierPayload(
   plaintext: string,
   env: EnvLike = process.env,
): string {
   const key = currentKey(env);
   const iv = crypto.randomBytes(IV_BYTES);
   const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
   const ciphertext = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
   ]);
   const tag = cipher.getAuthTag();
   return [
      FORMAT_VERSION,
      iv.toString("base64"),
      tag.toString("base64"),
      ciphertext.toString("base64"),
   ].join(".");
}

export interface DecryptedCourierPayload {
   plaintext: string;
   /** True when the value was encrypted under the PREVIOUS key —
    * the caller should re-encrypt it under the current key. */
   underPreviousKey: boolean;
}

function tryDecrypt(
   key: Buffer,
   iv: Buffer,
   tag: Buffer,
   ciphertext: Buffer,
): string {
   const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
   decipher.setAuthTag(tag);
   return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      "utf8",
   );
}

/**
 * Decrypt a stored payload. Throws CourierCryptoError on ANY
 * problem — missing/invalid current key, unknown format, wrong
 * key, or tampered ciphertext/tag. Callers map the throw to a
 * stored-health state; the detail never carries secret material.
 */
export function decryptCourierPayload(
   stored: string,
   env: EnvLike = process.env,
): DecryptedCourierPayload {
   const parts = typeof stored === "string" ? stored.split(".") : [];
   if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
      throw new CourierCryptoError(
         "malformed",
         "Unrecognized encrypted courier payload format.",
      );
   }
   const iv = Buffer.from(parts[1], "base64");
   const tag = Buffer.from(parts[2], "base64");
   const ciphertext = Buffer.from(parts[3], "base64");
   if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length === 0) {
      throw new CourierCryptoError("malformed", "Malformed encrypted courier payload.");
   }
   const key = currentKey(env); // throws key-missing / key-invalid
   try {
      return {
         plaintext: tryDecrypt(key, iv, tag, ciphertext),
         underPreviousKey: false,
      };
   } catch {
      const prev = previousKey(env);
      if (prev) {
         try {
            return {
               plaintext: tryDecrypt(prev, iv, tag, ciphertext),
               underPreviousKey: true,
            };
         } catch {
            // fall through to the generic failure below
         }
      }
      throw new CourierCryptoError(
         "decrypt-failed",
         "Stored courier credentials could not be decrypted.",
      );
   }
}
