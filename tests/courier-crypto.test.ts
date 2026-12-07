import { describe, it, expect } from "vitest";
import {
   CourierCryptoError,
   checkCourierKey,
   decryptCourierPayload,
   encryptCourierPayload,
   getCourierEncryptionStatus,
} from "@src/lib/courier/crypto";

// Courier Phase 2: encryption for stored provider credentials.
// Hermetic — keys are throwaway fixtures, no DB, no network.

const KEY_A = Buffer.alloc(32, 0x11).toString("base64");
const KEY_B = Buffer.alloc(32, 0x22).toString("base64");
const ENV_A = { COURIER_ENCRYPTION_KEY: KEY_A };
const ENV_B = { COURIER_ENCRYPTION_KEY: KEY_B };

describe("courier key validation (strict canonical base64, 32 bytes)", () => {
   it("accepts a canonical 32-byte key", () => {
      expect(checkCourierKey(KEY_A).state).toBe("ok");
   });

   it("reports a missing key separately from an invalid one", () => {
      expect(checkCourierKey(undefined).state).toBe("missing");
      expect(checkCourierKey("").state).toBe("missing");
      expect(checkCourierKey("   ").state).toBe("missing");
   });

   it("rejects non-base64 and base64url alphabets", () => {
      expect(checkCourierKey("not base64!!").state).toBe("invalid");
      // base64url uses - and _ instead of + and /
      const urlSafe = Buffer.alloc(32, 0xff).toString("base64url");
      expect(checkCourierKey(urlSafe).state).toBe("invalid");
   });

   it("rejects keys that decode to anything but 32 bytes", () => {
      expect(checkCourierKey(Buffer.alloc(16, 1).toString("base64")).state).toBe(
         "invalid",
      );
      expect(checkCourierKey(Buffer.alloc(64, 1).toString("base64")).state).toBe(
         "invalid",
      );
   });

   it("rejects non-canonical encodings (padding / whitespace tricks)", () => {
      expect(checkCourierKey(KEY_A.slice(0, -1)).state).toBe("invalid"); // truncated padding
      expect(checkCourierKey(`${KEY_A.slice(0, 10)} ${KEY_A.slice(10)}`).state).toBe(
         "invalid",
      );
      expect(checkCourierKey(`${KEY_A}====`).state).toBe("invalid");
   });

   it("encryption status distinguishes missing / invalid / previous", () => {
      expect(getCourierEncryptionStatus({})).toEqual({
         keyConfigured: false,
         keyValid: false,
         previousKeyConfigured: false,
         previousKeyValid: false,
      });
      expect(
         getCourierEncryptionStatus({ COURIER_ENCRYPTION_KEY: "bogus" }),
      ).toMatchObject({ keyConfigured: true, keyValid: false });
      expect(
         getCourierEncryptionStatus({
            COURIER_ENCRYPTION_KEY: KEY_A,
            COURIER_ENCRYPTION_KEY_PREVIOUS: KEY_B,
         }),
      ).toEqual({
         keyConfigured: true,
         keyValid: true,
         previousKeyConfigured: true,
         previousKeyValid: true,
      });
      expect(
         getCourierEncryptionStatus({
            COURIER_ENCRYPTION_KEY: KEY_A,
            COURIER_ENCRYPTION_KEY_PREVIOUS: "bogus",
         }),
      ).toMatchObject({ previousKeyConfigured: true, previousKeyValid: false });
   });
});

describe("courier payload encryption (AES-256-GCM)", () => {
   it("round-trips a payload", () => {
      const ciphertext = encryptCourierPayload('{"PATHAO_PASSWORD":"s3cret"}', ENV_A);
      expect(ciphertext.startsWith("v1.")).toBe(true);
      expect(ciphertext).not.toContain("s3cret");
      const out = decryptCourierPayload(ciphertext, ENV_A);
      expect(out.plaintext).toBe('{"PATHAO_PASSWORD":"s3cret"}');
      expect(out.underPreviousKey).toBe(false);
   });

   it("uses a random IV — the same plaintext encrypts differently", () => {
      const a = encryptCourierPayload("payload", ENV_A);
      const b = encryptCourierPayload("payload", ENV_A);
      expect(a).not.toBe(b);
   });

   it("detects tampering with the ciphertext", () => {
      const ciphertext = encryptCourierPayload("payload", ENV_A);
      const parts = ciphertext.split(".");
      const body = parts[3];
      parts[3] = (body[0] === "A" ? "B" : "A") + body.slice(1);
      expect(() => decryptCourierPayload(parts.join("."), ENV_A)).toThrow(
         CourierCryptoError,
      );
   });

   it("detects tampering with the auth tag", () => {
      const ciphertext = encryptCourierPayload("payload", ENV_A);
      const parts = ciphertext.split(".");
      const tag = parts[2];
      parts[2] = (tag[0] === "A" ? "B" : "A") + tag.slice(1);
      expect(() => decryptCourierPayload(parts.join("."), ENV_A)).toThrow(
         CourierCryptoError,
      );
   });

   it("fails under the wrong key", () => {
      const ciphertext = encryptCourierPayload("payload", ENV_A);
      expect(() => decryptCourierPayload(ciphertext, ENV_B)).toThrow(
         /could not be decrypted/,
      );
   });

   it("rejects malformed stored values", () => {
      expect(() => decryptCourierPayload("garbage", ENV_A)).toThrow(CourierCryptoError);
      expect(() => decryptCourierPayload("v2.a.b.c", ENV_A)).toThrow(CourierCryptoError);
      expect(() => decryptCourierPayload("", ENV_A)).toThrow(CourierCryptoError);
   });

   it("fails closed when the key is missing or invalid", () => {
      expect(() => encryptCourierPayload("x", {})).toThrow(/not set/);
      expect(() =>
         encryptCourierPayload("x", { COURIER_ENCRYPTION_KEY: "bogus" }),
      ).toThrow(/invalid/);
      const ciphertext = encryptCourierPayload("x", ENV_A);
      expect(() => decryptCourierPayload(ciphertext, {})).toThrow(/not set/);
   });
});

describe("courier key rotation (previous key)", () => {
   it("decrypts previous-key data and flags it for re-encryption", () => {
      const ciphertext = encryptCourierPayload("payload", ENV_A);
      const rotated = {
         COURIER_ENCRYPTION_KEY: KEY_B,
         COURIER_ENCRYPTION_KEY_PREVIOUS: KEY_A,
      };
      const out = decryptCourierPayload(ciphertext, rotated);
      expect(out.plaintext).toBe("payload");
      expect(out.underPreviousKey).toBe(true);
   });

   it("an invalid previous key is ignored, never fatal", () => {
      const ciphertext = encryptCourierPayload("payload", ENV_A);
      const out = decryptCourierPayload(ciphertext, {
         COURIER_ENCRYPTION_KEY: KEY_A,
         COURIER_ENCRYPTION_KEY_PREVIOUS: "bogus",
      });
      expect(out.plaintext).toBe("payload");
      expect(out.underPreviousKey).toBe(false);
   });

   it("fails when neither key can decrypt", () => {
      const ciphertext = encryptCourierPayload("payload", ENV_A);
      expect(() =>
         decryptCourierPayload(ciphertext, {
            COURIER_ENCRYPTION_KEY: KEY_B,
            COURIER_ENCRYPTION_KEY_PREVIOUS: Buffer.alloc(32, 0x33).toString("base64"),
         }),
      ).toThrow(CourierCryptoError);
   });
});
