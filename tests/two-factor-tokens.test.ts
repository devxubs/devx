import { describe, it, expect, beforeAll } from "vitest";
import jwt from "jsonwebtoken";
import {
   signChallengeToken,
   signToken,
   verifyChallengeToken,
   verifyToken,
} from "../src/lib/auth";

/**
 * Phase E5: token purpose separation + backward compatibility.
 * A dedicated JWT_SECRET is set for this file's process BEFORE
 * any token is signed (auth reads the env value at call time).
 * The legacy token below is signed by hand with the pre-E5
 * payload shape — no purpose claim at all.
 */

const TEST_SECRET = "e5-test-secret-not-used-anywhere-else-0123456789";

beforeAll(() => {
   process.env.JWT_SECRET = TEST_SECRET;
});

describe("token purpose separation", () => {
   it("new session tokens carry purpose=session and verify as sessions", () => {
      const token = signToken({ id: "u1", email: "a@b.c", name: "A", role: "Admin", tv: 3 });
      const session = verifyToken(token);
      expect(session?.id).toBe("u1");
      expect(session?.purpose).toBe("session");
      expect(session?.tv).toBe(3);
   });

   it("LEGACY tokens without a purpose claim remain valid sessions", () => {
      const legacy = jwt.sign(
         { id: "u1", email: "a@b.c", name: "A", role: "Admin", tv: 0 },
         TEST_SECRET,
         { expiresIn: "7d", algorithm: "HS256" },
      );
      const session = verifyToken(legacy);
      expect(session?.id).toBe("u1");
      expect(session?.purpose).toBeUndefined();
   });

   it("a challenge token is NOT a session token", () => {
      const challenge = signChallengeToken("u1", "jti-123");
      expect(verifyToken(challenge)).toBeNull();
   });

   it("challenge verification accepts only challenge tokens", () => {
      const challenge = signChallengeToken("u1", "jti-123");
      expect(verifyChallengeToken(challenge)).toEqual({ userId: "u1", jti: "jti-123" });

      const session = signToken({ id: "u1", email: "a@b.c", name: "A", role: "Admin", tv: 0 });
      expect(verifyChallengeToken(session)).toBeNull();

      const legacy = jwt.sign({ id: "u1", tv: 0 }, TEST_SECRET, {
         expiresIn: "7d",
         algorithm: "HS256",
      });
      expect(verifyChallengeToken(legacy)).toBeNull();
   });

   it("expired and wrongly-signed challenge tokens are rejected", () => {
      const expired = jwt.sign(
         { sub: "u1", purpose: "2fa-challenge", jti: "jti-old" },
         TEST_SECRET,
         { algorithm: "HS256", expiresIn: -10 },
      );
      expect(verifyChallengeToken(expired)).toBeNull();

      const forged = jwt.sign(
         { sub: "u1", purpose: "2fa-challenge", jti: "jti-x" },
         "a-different-secret",
         { algorithm: "HS256", expiresIn: "5m" },
      );
      expect(verifyChallengeToken(forged)).toBeNull();
      expect(verifyChallengeToken("not-a-token")).toBeNull();
      expect(verifyChallengeToken(null)).toBeNull();
   });
});
