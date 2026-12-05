import { describe, it, expect } from "vitest";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "../src/lib/auth";

/**
 * Phase E2 (L1): the login route's unknown-account branch runs
 * verifyPassword against DUMMY_PASSWORD_HASH so it performs the
 * same bcrypt work as the wrong-password branch. These tests
 * pin the properties that make the equalization real: the dummy
 * is a genuine cost-12 bcrypt hash (so compare() does full
 * work), and no plausible password verifies against it.
 */
describe("DUMMY_PASSWORD_HASH (Phase E2, L1)", () => {
   it("is a bcrypt hash at cost 12, like real password hashes", () => {
      expect(DUMMY_PASSWORD_HASH).toMatch(/^\$2[aby]\$12\$/);
   });

   it("never verifies a candidate password", async () => {
      await expect(verifyPassword("password", DUMMY_PASSWORD_HASH)).resolves.toBe(false);
      await expect(verifyPassword("", DUMMY_PASSWORD_HASH)).resolves.toBe(false);
      await expect(verifyPassword("QaTest#2026Admin", DUMMY_PASSWORD_HASH)).resolves.toBe(false);
   });

   it("takes real bcrypt time (the comparison is not short-circuited)", async () => {
      const start = Date.now();
      await verifyPassword("timing-probe", DUMMY_PASSWORD_HASH);
      // Cost-12 bcryptjs in this environment takes well over
      // 50 ms; a malformed hash would return in ~0 ms. The bound
      // is deliberately loose — it only proves full work ran.
      expect(Date.now() - start).toBeGreaterThan(50);
   });
});
