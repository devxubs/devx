import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@src/lib/prisma";
import { DUMMY_PASSWORD_HASH, verifyPassword, signToken, signChallengeToken } from "@src/lib/auth";
import { createChallenge } from "@src/lib/totp";
import {
   checkRateLimit,
   getClientIp,
   hitRateLimit,
   resetRateLimit,
} from "@src/lib/rateLimit";
import { logAuditStandalone, requestAuditContext } from "@src/lib/audit";
import { maybeNotifyRepeatedFailedLogins } from "@src/lib/notify";

// Brute-force protection: at most 10 failed login attempts per
// email+IP pair in a 15-minute window, then 429 until the window ends.
// Follow-up round: a second, IP-only bucket with the same threshold
// runs alongside the pair bucket, so rotating through many email
// addresses from one address is throttled too. The client IP comes
// from getClientIp (proxy-asserted headers; the client-controlled
// first x-forwarded-for hop is never trusted).
//
// Phase E1 (M2): a third bucket — per ACCOUNT (the attempted
// email), independent of client IP, 50 failures per window. The
// two IP-derived buckets are only as trustworthy as the proxy
// that sets the headers (see lib/rateLimit): behind no proxy, a
// client can rotate x-real-ip / x-forwarded-for and mint a fresh
// pair+IP bucket per request. The account bucket cannot be
// rotated away. It is deliberately NOT part of the pre-check
// above and never blocks a request outright: it only converts
// the response to a FAILED attempt from 401 to 429 once the
// account's failures pass 50, and a successful sign-in resets
// it. A correct password therefore always works — nobody can
// use this bucket to lock the legitimate account holder out.
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_ACCOUNT_MAX_ATTEMPTS = 50;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function loginRateLimitKey(request: NextRequest, email: string): string {
   return `login:${email.toLowerCase().trim()}:${getClientIp(request)}`;
}

function loginIpRateLimitKey(request: NextRequest): string {
   return `login-ip:${getClientIp(request)}`;
}

// Phase E1 (M2): the account backstop bucket key — the attempted
// email only, deliberately without any IP component.
function loginAccountRateLimitKey(email: string): string {
   return `login-account:${email.toLowerCase().trim()}`;
}

// The shared 429 response for every rate-limit refusal in this
// route, so the body and Retry-After behavior stay identical
// whichever bucket produced the refusal.
function tooManyAttempts(retryAfterSeconds: number): NextResponse {
   return NextResponse.json(
      { error: "Too many failed login attempts. Please try again later." },
      {
         status: 429,
         headers: { "Retry-After": String(retryAfterSeconds) },
      },
   );
}

export async function POST(request: NextRequest) {
   try {
      const body = await request.json();
      const { email, password } = body;

      if (!email || !password) {
         return NextResponse.json(
            { error: "Email and password are required" },
            { status: 400 },
         );
      }

      const rateKey = loginRateLimitKey(request, email);
      const ipRateKey = loginIpRateLimitKey(request);
      // Either bucket can block; when both do, the longer wait wins.
      const pairState = checkRateLimit(rateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS);
      const ipState = checkRateLimit(ipRateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS);
      if (!pairState.allowed || !ipState.allowed) {
         const retryAfterSeconds = Math.max(
            pairState.allowed ? 0 : pairState.retryAfterSeconds,
            ipState.allowed ? 0 : ipState.retryAfterSeconds,
         );
         return tooManyAttempts(retryAfterSeconds);
      }

      const user = await prisma.user.findUnique({
         where: { email: email.toLowerCase().trim() },
         include: { role: true },
      });

      if (!user || !user.passwordHash) {
         // Phase E2 (L1): perform the same bcrypt work the
         // wrong-password path performs, against the precomputed
         // dummy hash, so this branch's response time does not
         // reveal that the account does not exist. The result is
         // deliberately discarded — this branch always ends in
         // the generic 401 below.
         await verifyPassword(password, DUMMY_PASSWORD_HASH);
         hitRateLimit(rateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS);
         hitRateLimit(ipRateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS);
         // Phase E1 (M2): the account backstop counts this
         // failure too — keyed by the attempted email, so it
         // also throttles spraying an address that has no
         // account (yet).
         const accountState = hitRateLimit(
            loginAccountRateLimitKey(email),
            LOGIN_ACCOUNT_MAX_ATTEMPTS,
            LOGIN_WINDOW_MS,
         );
         // Phase C3: failed attempts are audit-logged (the
         // attempted email, IP and user agent — never the
         // password). logAuditStandalone swallows its own
         // errors, so auditing can never break authentication;
         // the response stays the generic 401 either way.
         await logAuditStandalone({
            actor: { id: null, label: email.toLowerCase().trim() },
            action: "LOGIN_FAILED",
            entityType: "USER",
            entityId: "unknown",
            summary: `Failed sign-in attempt for ${email.toLowerCase().trim()} (no such account)`,
            ...requestAuditContext(request),
         });
         // Once the account bucket is exhausted, further FAILED
         // attempts are refused with 429 instead of 401 (Phase
         // E1) — the audit row above is still written, exactly
         // as for any other failed attempt.
         if (!accountState.allowed) {
            return tooManyAttempts(accountState.retryAfterSeconds);
         }
         return NextResponse.json(
            { error: "Invalid email or password" },
            { status: 401 },
         );
      }

      const isValid = await verifyPassword(password, user.passwordHash);
      if (!isValid) {
         hitRateLimit(rateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS);
         hitRateLimit(ipRateKey, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS);
         // Phase E1 (M2): the account backstop — this failure
         // counts against the account no matter which IP the
         // request claimed.
         const accountState = hitRateLimit(
            loginAccountRateLimitKey(email),
            LOGIN_ACCOUNT_MAX_ATTEMPTS,
            LOGIN_WINDOW_MS,
         );
         // Phase C3: same audit treatment as the unknown-account
         // branch; the target account is known here, so the row
         // points at it. The actor stays unattributed — the
         // attempter only CLAIMED this identity.
         await logAuditStandalone({
            actor: { id: null, label: email.toLowerCase().trim() },
            action: "LOGIN_FAILED",
            entityType: "USER",
            entityId: user.id,
            entityCustomId: user.customId,
            summary: `Failed sign-in attempt for ${user.email}`,
            ...requestAuditContext(request),
         });
         // Phase C4: if this account's failures inside the
         // configured window have reached the threshold, alert
         // the administrators (once per account per window).
         // The helper never throws and never delays the 401
         // beyond its two small reads.
         await maybeNotifyRepeatedFailedLogins(user);
         // Phase E1 (M2): past 50 account failures in the
         // window, further wrong passwords get 429 — but only
         // wrong ones; a correct password still signs in (and
         // resets this bucket) below.
         if (!accountState.allowed) {
            return tooManyAttempts(accountState.retryAfterSeconds);
         }
         return NextResponse.json(
            { error: "Invalid email or password" },
            { status: 401 },
         );
      }

      if (user.status === "SUSPENDED") {
         return NextResponse.json(
            { error: "Account suspended. Contact administrator." },
            { status: 403 },
         );
      }

      // Phase 1 (S-2): INACTIVE accounts (the users API's soft-delete /
      // deactivation state) must not be able to sign in either.
      if (user.status === "INACTIVE") {
         return NextResponse.json(
            { error: "Account inactive. Contact administrator." },
            { status: 403 },
         );
      }

      // Successful login clears the PAIR bucket's failed-attempt
      // counter. The IP-only bucket is deliberately NOT reset: it
      // decays by window only, so one success cannot launder a
      // distributed guessing run from the same address.
      resetRateLimit(rateKey);
      // Phase E1 (M2): the account backstop is reset too — it
      // exists to throttle guessing, and a successful sign-in
      // proves the holder is present; leaving their counter
      // near the limit would punish them for an attacker's run.
      resetRateLimit(loginAccountRateLimitKey(email));

      // Phase E5: a 2FA-enabled account does NOT get a session
      // yet. Create the DB-backed challenge and return its token
      // in the response body — never as a cookie. The LOGIN
      // audit row below is written by the challenge endpoint
      // when the second factor completes; for these accounts a
      // password-only success is not a completed sign-in.
      if (user.twoFactorEnabled && user.totpSecret) {
         const { jti } = await createChallenge(user.id);
         return NextResponse.json(
            {
               twoFactorRequired: true,
               challengeToken: signChallengeToken(user.id, jti),
               expiresInSeconds: 300,
            },
            { status: 200 },
         );
      }

      // Phase 4 (D1): LOGIN audit row — standalone insert AFTER
      // successful authentication; logAuditStandalone swallows its
      // own errors, so a failed audit write can never break login.
      await logAuditStandalone({
         actor: { id: user.id, label: user.name || user.email },
         action: "LOGIN",
         entityType: "USER",
         entityId: user.id,
         entityCustomId: user.customId,
         summary: `${user.name || user.email} signed in`,
         ...requestAuditContext(request),
      });

      const token = signToken({
         id: user.id,
         email: user.email,
         name: user.name,
         role: user.role?.name || null,
         tv: user.tokenVersion,
      });

      const response = NextResponse.json(
         {
            success: true,
            user: {
               id: user.id,
               email: user.email,
               name: user.name,
               role: user.role?.name || null,
            },
         },
         { status: 200 },
      );

      // Set cookie
      response.cookies.set("devx_token", token, {
         httpOnly: true,
         secure: process.env.NODE_ENV === "production",
         sameSite: "lax",
         maxAge: 60 * 60 * 24 * 7,
         path: "/",
      });

      return response;
   } catch (error) {
      return NextResponse.json(
         { error: "Internal server error during login" },
         { status: 500 },
      );
   }
}
