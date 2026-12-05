import { describe, it, expect } from "vitest";
import bcrypt from "bcryptjs";
import { generateSync } from "otplib";
import {
   buildOtpauthUri,
   currentTotpStep,
   generateRecoveryCodes,
   generateTotpSecret,
   hashRecoveryCode,
   normalizeRecoveryCode,
   verifyTotpCode,
} from "../src/lib/totp";

/**
 * Phase E5: TOTP verification semantics. Codes are generated
 * in-test with otplib itself — no real authenticator app is
 * involved. The database-backed challenge functions
 * (getChallengeContext, the completion transactions) are covered
 * by live API QA, not here.
 */

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const codeAtStep = (step: number) => generateSync({ secret: SECRET, epoch: step * 30 });

describe("totp helpers", () => {
   it("generates 32-character base32 secrets", () => {
      const secret = generateTotpSecret();
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(generateTotpSecret()).not.toBe(secret);
   });

   it("builds an otpauth URI with issuer, label, and secret", () => {
      const uri = buildOtpauthUri(SECRET, "cashier@devxpos.com");
      expect(uri.startsWith("otpauth://totp/")).toBe(true);
      expect(uri).toContain(encodeURIComponent("DevX POS"));
      expect(uri).toContain(encodeURIComponent("cashier@devxpos.com"));
      expect(uri).toContain(`secret=${SECRET}`);
   });

   it("accepts the current step's code and returns that step", () => {
      const nowMs = Date.now();
      const step = currentTotpStep(nowMs);
      expect(verifyTotpCode(SECRET, codeAtStep(step), nowMs)).toBe(step);
   });

   it("accepts the ±1 neighbour steps and returns the MATCHED step", () => {
      const step = currentTotpStep();
      const nowMs = step * 30 * 1000 + 5000; // inside step `step`
      expect(verifyTotpCode(SECRET, codeAtStep(step - 1), nowMs)).toBe(step - 1);
      expect(verifyTotpCode(SECRET, codeAtStep(step + 1), nowMs)).toBe(step + 1);
   });

   it("rejects codes from outside the ±1 window", () => {
      const step = currentTotpStep();
      const nowMs = step * 30 * 1000 + 5000;
      expect(verifyTotpCode(SECRET, codeAtStep(step - 2), nowMs)).toBeNull();
      expect(verifyTotpCode(SECRET, codeAtStep(step + 5), nowMs)).toBeNull();
   });

   it("rejects malformed codes without throwing", () => {
      for (const bad of ["", "12345", "1234567", "abcdef", "12 34", null, undefined, 123456]) {
         expect(verifyTotpCode(SECRET, bad as never)).toBeNull();
      }
      // Whitespace inside a genuine code is tolerated (apps and
      // users both produce "123 456" style input).
      const step = currentTotpStep();
      const code = codeAtStep(step);
      expect(verifyTotpCode(SECRET, `${code.slice(0, 3)} ${code.slice(3)}`)).toBe(step);
   });
});

describe("recovery code helpers", () => {
   it("generates 10 formatted, unambiguous codes", () => {
      const codes = generateRecoveryCodes();
      expect(codes).toHaveLength(10);
      expect(new Set(codes).size).toBe(10);
      for (const code of codes) {
         expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
         expect(code).not.toMatch(/[ILO01]/);
      }
   });

   it("normalizes case, dashes, and spaces for comparison", () => {
      expect(normalizeRecoveryCode("ab3d-ef7h")).toBe("AB3DEF7H");
      expect(normalizeRecoveryCode(" AB3D EF7H ")).toBe("AB3DEF7H");
      expect(normalizeRecoveryCode(null)).toBe("");
   });

   it("hashes are bcrypt and verify against the normalized form", async () => {
      const [code] = generateRecoveryCodes(1);
      const hash = await hashRecoveryCode(code);
      expect(hash.startsWith("$2")).toBe(true);
      expect(await bcrypt.compare(normalizeRecoveryCode(code.toLowerCase()), hash)).toBe(true);
      expect(await bcrypt.compare("ZZZZZZZZ", hash)).toBe(false);
   });
});
