import crypto from "crypto";

/**
 * Phase E5: AES-256-GCM encryption for TOTP secrets at rest.
 *
 * The encryption key comes ONLY from the TOTP_ENCRYPTION_KEY
 * environment variable (32 bytes, base64) — independent from
 * JWT_SECRET so either can rotate alone. An optional
 * TOTP_ENCRYPTION_KEY_PREVIOUS enables lazy key rotation:
 * decryption tries the current key, then the previous one, and
 * the caller re-encrypts under the current key on next use.
 *
 * Stored format (versioned, single string):
 *   v1.<base64 iv>.<base64 authTag>.<base64 ciphertext>
 * A random 12-byte IV is generated per encryption and the GCM
 * auth tag makes any tampering fail decryption. Nothing in this
 * module logs key material or plaintext.
 */

const FORMAT_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

function decodeKey(raw: string | undefined, name: string): Buffer {
   if (!raw || !raw.trim()) {
      throw new Error(`${name} is not set — 2FA is unavailable`);
   }
   let key: Buffer;
   try {
      key = Buffer.from(raw.trim(), "base64");
   } catch {
      throw new Error(`${name} is not valid base64`);
   }
   if (key.length !== KEY_BYTES) {
      throw new Error(`${name} must decode to exactly ${KEY_BYTES} bytes`);
   }
   return key;
}

function currentKey(): Buffer {
   return decodeKey(process.env.TOTP_ENCRYPTION_KEY, "TOTP_ENCRYPTION_KEY");
}

function previousKey(): Buffer | null {
   const raw = process.env.TOTP_ENCRYPTION_KEY_PREVIOUS;
   if (!raw || !raw.trim()) return null;
   try {
      return decodeKey(raw, "TOTP_ENCRYPTION_KEY_PREVIOUS");
   } catch {
      return null;
   }
}

/** Encrypt a plaintext TOTP secret for storage in User.totpSecret. */
export function encryptTotpSecret(plaintext: string): string {
   const key = currentKey();
   const iv = crypto.randomBytes(IV_BYTES);
   const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
   const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
   const tag = cipher.getAuthTag();
   return [
      FORMAT_VERSION,
      iv.toString("base64"),
      tag.toString("base64"),
      ciphertext.toString("base64"),
   ].join(".");
}

export interface DecryptedSecret {
   plaintext: string;
   /** True when the value was encrypted under the PREVIOUS key —
    * the caller should re-encrypt it under the current key. */
   underPreviousKey: boolean;
}

function tryDecrypt(key: Buffer, iv: Buffer, tag: Buffer, ciphertext: Buffer): string {
   const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
   decipher.setAuthTag(tag);
   return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/**
 * Decrypt a stored TOTP secret. Throws on ANY problem — unknown
 * format version, malformed segments, wrong key, or tampered
 * ciphertext/tag (GCM authentication failure). Callers map the
 * throw to a generic 2FA failure; the detail never reaches a
 * client or a log with secret material.
 */
export function decryptTotpSecret(stored: string): DecryptedSecret {
   const parts = typeof stored === "string" ? stored.split(".") : [];
   if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
      throw new Error("Unrecognized encrypted-secret format");
   }
   const iv = Buffer.from(parts[1], "base64");
   const tag = Buffer.from(parts[2], "base64");
   const ciphertext = Buffer.from(parts[3], "base64");
   if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length === 0) {
      throw new Error("Malformed encrypted secret");
   }
   try {
      return { plaintext: tryDecrypt(currentKey(), iv, tag, ciphertext), underPreviousKey: false };
   } catch (primaryError) {
      const prev = previousKey();
      if (prev) {
         try {
            return { plaintext: tryDecrypt(prev, iv, tag, ciphertext), underPreviousKey: true };
         } catch {
            // fall through to the original error
         }
      }
      throw primaryError;
   }
}

/** SHA-256 hex — used for challenge token hashes (never store a raw jti). */
export function sha256Hex(value: string): string {
   return crypto.createHash("sha256").update(value).digest("hex");
}
