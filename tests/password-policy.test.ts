import { describe, it, expect } from "vitest";
import { MIN_PASSWORD_LENGTH, validatePassword } from "../src/lib/auth";

/**
 * Phase C2: the shared password policy. Every password-setting
 * surface (register, user create, user update, change-password)
 * routes through validatePassword, so these boundaries are the
 * contract for all of them. Existing passwords are never
 * re-validated at sign-in — only setting a password is gated.
 */
describe("validatePassword (Phase C2)", () => {
   it("sets the floor at 12 characters", () => {
      expect(MIN_PASSWORD_LENGTH).toBe(12);
   });

   it("rejects shorter passwords with a clear message", () => {
      expect(validatePassword("a".repeat(11))).toBe(
         "Password must be at least 12 characters",
      );
      expect(validatePassword("short")).toBe(
         "Password must be at least 12 characters",
      );
      expect(validatePassword("")).toBe(
         "Password must be at least 12 characters",
      );
   });

   it("accepts passwords at and above the floor", () => {
      expect(validatePassword("a".repeat(12))).toBeNull();
      expect(validatePassword("a much longer passphrase")).toBeNull();
   });

   it("rejects non-string input instead of throwing", () => {
      expect(validatePassword(undefined)).toBe(
         "Password must be at least 12 characters",
      );
      expect(validatePassword(null)).toBe(
         "Password must be at least 12 characters",
      );
      expect(validatePassword(123456789012)).toBe(
         "Password must be at least 12 characters",
      );
   });
});
