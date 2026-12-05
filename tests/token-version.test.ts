import { describe, it, expect, beforeAll, afterAll } from "vitest";
import jwt from "jsonwebtoken";
import {
   signToken,
   tokenVersionMatches,
   verifyToken,
} from "../src/lib/auth";

/**
 * Phase D1: tokenVersion revocation semantics.
 *
 * The pure comparison is the contract every gate relies on:
 * a missing/malformed claim counts as version 0, which is what
 * keeps pre-D1 tokens (no `tv` claim at all) valid while
 * accounts sit at version 0 — and invalidates them the moment
 * a password change / admin reset bumps the account.
 */
describe("tokenVersionMatches (Phase D1)", () => {
   it("treats a missing claim as version 0 (legacy tokens)", () => {
      expect(tokenVersionMatches(undefined, 0)).toBe(true);
      expect(tokenVersionMatches(undefined, 1)).toBe(false);
      expect(tokenVersionMatches(null, 0)).toBe(true);
   });

   it("matches only the exact current version", () => {
      expect(tokenVersionMatches(0, 0)).toBe(true);
      expect(tokenVersionMatches(3, 3)).toBe(true);
      expect(tokenVersionMatches(2, 3)).toBe(false);
      expect(tokenVersionMatches(4, 3)).toBe(false);
   });

   it("treats malformed claims as version 0 instead of throwing", () => {
      expect(tokenVersionMatches("3", 3)).toBe(false);
      expect(tokenVersionMatches("0", 0)).toBe(true);
      expect(tokenVersionMatches(Number.NaN, 0)).toBe(true);
      expect(tokenVersionMatches({}, 0)).toBe(true);
   });
});

describe("tv claim round-trip (Phase D1)", () => {
   const SECRET = "d1-token-version-test-secret";
   let previous: string | undefined;

   beforeAll(() => {
      previous = process.env.JWT_SECRET;
      process.env.JWT_SECRET = SECRET;
   });

   afterAll(() => {
      if (previous === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous;
   });

   it("signToken embeds the version and verifyToken returns it", () => {
      const token = signToken({
         id: "u1",
         email: "a@b.com",
         name: "A",
         role: "Admin",
         tv: 3,
      });
      const session = verifyToken(token);
      expect(session?.tv).toBe(3);
      expect(tokenVersionMatches(session?.tv, 3)).toBe(true);
      expect(tokenVersionMatches(session?.tv, 4)).toBe(false);
   });

   it("signToken defaults the claim to 0", () => {
      const token = signToken({ id: "u1", email: "a@b.com" });
      expect(verifyToken(token)?.tv).toBe(0);
   });

   it("a legacy token with no tv claim verifies and counts as version 0", () => {
      // Exactly what the pre-D1 build issued: the four original
      // claims and nothing else.
      const legacy = jwt.sign(
         { id: "u1", email: "a@b.com", name: "A", role: "Admin" },
         SECRET,
         { expiresIn: "7d", algorithm: "HS256" },
      );
      const session = verifyToken(legacy);
      expect(session).not.toBeNull();
      expect(session?.tv).toBeUndefined();
      // Valid while the account is at version 0…
      expect(tokenVersionMatches(session?.tv, 0)).toBe(true);
      // …and revoked by the first bump.
      expect(tokenVersionMatches(session?.tv, 1)).toBe(false);
   });
});
