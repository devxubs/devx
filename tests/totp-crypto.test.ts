import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "crypto";
import { encryptTotpSecret, decryptTotpSecret } from "../src/lib/totpCrypto";

/**
 * Phase E5: AES-256-GCM secret encryption. The module reads its
 * keys from the environment at call time, so each test sets the
 * exact key material it needs. No real key is used anywhere.
 */

const keyA = crypto.randomBytes(32).toString("base64");
const keyB = crypto.randomBytes(32).toString("base64");
const SECRET = "JBSWY3DPEHPK3PXP";

let savedCurrent: string | undefined;
let savedPrevious: string | undefined;

beforeEach(() => {
   savedCurrent = process.env.TOTP_ENCRYPTION_KEY;
   savedPrevious = process.env.TOTP_ENCRYPTION_KEY_PREVIOUS;
   process.env.TOTP_ENCRYPTION_KEY = keyA;
   delete process.env.TOTP_ENCRYPTION_KEY_PREVIOUS;
});

afterEach(() => {
   if (savedCurrent === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
   else process.env.TOTP_ENCRYPTION_KEY = savedCurrent;
   if (savedPrevious === undefined) delete process.env.TOTP_ENCRYPTION_KEY_PREVIOUS;
   else process.env.TOTP_ENCRYPTION_KEY_PREVIOUS = savedPrevious;
});

describe("totpCrypto", () => {
   it("round-trips a secret through the versioned format", () => {
      const stored = encryptTotpSecret(SECRET);
      expect(stored.startsWith("v1.")).toBe(true);
      expect(stored.split(".")).toHaveLength(4);
      expect(stored).not.toContain(SECRET);
      const out = decryptTotpSecret(stored);
      expect(out.plaintext).toBe(SECRET);
      expect(out.underPreviousKey).toBe(false);
   });

   it("uses a fresh IV per encryption (same plaintext, different ciphertext)", () => {
      expect(encryptTotpSecret(SECRET)).not.toBe(encryptTotpSecret(SECRET));
   });

   it("rejects decryption under the wrong key", () => {
      const stored = encryptTotpSecret(SECRET);
      process.env.TOTP_ENCRYPTION_KEY = keyB;
      expect(() => decryptTotpSecret(stored)).toThrow();
   });

   it("rejects tampered ciphertext, tag, and IV", () => {
      const stored = encryptTotpSecret(SECRET);
      const [v, iv, tag, ct] = stored.split(".");
      const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1);
      expect(() => decryptTotpSecret([v, iv, tag, flip(ct)].join("."))).toThrow();
      expect(() => decryptTotpSecret([v, iv, flip(tag), ct].join("."))).toThrow();
      expect(() => decryptTotpSecret([v, flip(iv), tag, ct].join("."))).toThrow();
   });

   it("rejects malformed stored values", () => {
      for (const bad of ["", "v1", "v2.aa.bb.cc", "v1.@@.@@.@@", "plaintext", "v1.a.b"]) {
         expect(() => decryptTotpSecret(bad), bad).toThrow();
      }
   });

   it("fails closed when the key is missing or the wrong length", () => {
      delete process.env.TOTP_ENCRYPTION_KEY;
      expect(() => encryptTotpSecret(SECRET)).toThrow();
      process.env.TOTP_ENCRYPTION_KEY = crypto.randomBytes(16).toString("base64");
      expect(() => encryptTotpSecret(SECRET)).toThrow();
      process.env.TOTP_ENCRYPTION_KEY = "not-base64!!";
      expect(() => encryptTotpSecret(SECRET)).toThrow();
   });

   it("decrypts under the previous key during rotation and flags it", () => {
      const stored = encryptTotpSecret(SECRET); // under keyA
      process.env.TOTP_ENCRYPTION_KEY = keyB;
      process.env.TOTP_ENCRYPTION_KEY_PREVIOUS = keyA;
      const out = decryptTotpSecret(stored);
      expect(out.plaintext).toBe(SECRET);
      expect(out.underPreviousKey).toBe(true);
      // Re-encryption under the current key then decrypts cleanly
      // with no previous key configured.
      const rotated = encryptTotpSecret(out.plaintext);
      delete process.env.TOTP_ENCRYPTION_KEY_PREVIOUS;
      expect(decryptTotpSecret(rotated).underPreviousKey).toBe(false);
   });
});
