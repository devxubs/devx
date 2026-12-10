import { NextResponse } from "next/server";
import { getClientIp, hitRateLimit } from "@src/lib/rateLimit";

/**
 * Courier endpoint rate limiting (Phase 2). Per-process
 * in-memory buckets via the shared limiter, keyed by scope +
 * authenticated actor + client IP, so one staff account cannot
 * hammer booking / credential / test endpoints. This is a
 * abuse brake, not a distributed quota: buckets reset on
 * restart and are not shared across instances (documented
 * limitation of the shared limiter). Returns a 429 response
 * when exceeded, otherwise null.
 */
export function courierRateLimit(
   request: { headers: { get(name: string): string | null } },
   scope: string,
   actorId: string | null | undefined,
   maxAttempts: number,
   windowMs = 60_000,
): NextResponse | null {
   const key = `courier:${scope}:${actorId ?? "anon"}:${getClientIp(request)}`;
   const result = hitRateLimit(key, maxAttempts, windowMs);
   if (result.allowed) return null;
   return NextResponse.json(
      {
         error: "Too many courier requests. Please wait and try again.",
         code: "COURIER_RATE_LIMITED",
      },
      {
         status: 429,
         headers: { "Retry-After": String(result.retryAfterSeconds) },
      },
   );
}
