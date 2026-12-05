import { describe, it, expect } from "vitest";
import {
   checkRateLimit,
   hitRateLimit,
   resetRateLimit,
} from "../src/lib/rateLimit";

/**
 * The login route's three buckets (email+IP pair, IP-only, and
 * the Phase E1 account backstop) are all built from these three
 * primitives — the account backstop in particular relies on:
 * hits counting independently per key (so an IP-independent key
 * cannot be rotated away), the (max+1)-th hit reporting
 * allowed=false with a positive retryAfter, checkRateLimit not
 * recording, and resetRateLimit clearing a key on success.
 * Unique keys per test keep the module-level bucket map from
 * leaking state between cases.
 */
describe("rateLimit primitives (login buckets)", () => {
   it("allows up to maxAttempts hits, then refuses with a retryAfter", () => {
      const key = "t:basic";
      const max = 3;
      const window = 60_000;
      expect(hitRateLimit(key, max, window).allowed).toBe(true);
      expect(hitRateLimit(key, max, window).allowed).toBe(true);
      const third = hitRateLimit(key, max, window);
      expect(third.allowed).toBe(true);
      expect(third.remaining).toBe(0);
      const fourth = hitRateLimit(key, max, window);
      expect(fourth.allowed).toBe(false);
      expect(fourth.retryAfterSeconds).toBeGreaterThan(0);
   });

   it("counts keys independently — a fresh key starts empty", () => {
      const window = 60_000;
      hitRateLimit("t:exhausted", 1, window);
      expect(hitRateLimit("t:exhausted", 1, window).allowed).toBe(false);
      // A different key (e.g. a rotated IP in the pair bucket, or
      // a different account in the backstop) is unaffected.
      expect(hitRateLimit("t:fresh", 1, window).allowed).toBe(true);
      expect(checkRateLimit("t:never-touched", 5, window).remaining).toBe(5);
   });

   it("checkRateLimit peeks without recording", () => {
      const key = "t:peek";
      const window = 60_000;
      hitRateLimit(key, 2, window);
      const peek1 = checkRateLimit(key, 2, window);
      const peek2 = checkRateLimit(key, 2, window);
      expect(peek1.remaining).toBe(1);
      expect(peek2.remaining).toBe(1);
      expect(peek1.allowed).toBe(true);
   });

   it("resetRateLimit clears the key (the successful-login reset)", () => {
      const key = "t:reset";
      const window = 60_000;
      hitRateLimit(key, 1, window);
      expect(hitRateLimit(key, 1, window).allowed).toBe(false);
      resetRateLimit(key);
      expect(hitRateLimit(key, 1, window).allowed).toBe(true);
   });

   it("a bucket expires with its window", async () => {
      const key = "t:expiry";
      const window = 40;
      hitRateLimit(key, 1, window);
      expect(hitRateLimit(key, 1, window).allowed).toBe(false);
      await new Promise((r) => setTimeout(r, 60));
      expect(hitRateLimit(key, 1, window).allowed).toBe(true);
   });
});
