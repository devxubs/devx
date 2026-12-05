import crypto from "crypto";
import bcrypt from "bcryptjs";
import { generateSecret, generateSync, generateURI } from "otplib";
import { prisma } from "@src/lib/prisma";
import { sha256Hex } from "@src/lib/totpCrypto";

/**
 * Phase E5: TOTP + recovery-code + login-challenge helpers.
 *
 * TOTP parameters are fixed app-wide: SHA-1 (otplib default),
 * 6 digits, 30-second step — the authenticator-app standard.
 * Verification computes the expected code for the current step
 * and its ±1 neighbours (the standard clock-drift tolerance)
 * and returns the MATCHED step, because the replay guard
 * (User.totpLastUsedStep) must record exactly which step was
 * consumed. All acceptance writes are guarded atomic updates —
 * see completeTotpChallenge / completeRecoveryChallenge.
 */

export const TOTP_ISSUER = "DevX POS";
export const TOTP_PERIOD_SECONDS = 30;
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const MAX_CHALLENGE_ATTEMPTS = 5;
export const RECOVERY_CODE_COUNT = 10;

/** Rate-limit bucket keys (existing src/lib/rateLimit.ts store). */
export const twoFactorChallengeRateLimitKey = (userId: string) => `2fa-challenge:${userId}`;
export const twoFactorSetupRateLimitKey = (userId: string) => `2fa-verify-setup:${userId}`;
export const twoFactorDisableRateLimitKey = (userId: string) => `2fa-disable:${userId}`;

export function generateTotpSecret(): string {
   return generateSecret();
}

export function buildOtpauthUri(secret: string, accountEmail: string): string {
   return generateURI({ secret, label: accountEmail, issuer: TOTP_ISSUER });
}

export function currentTotpStep(nowMs: number = Date.now()): number {
   return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

function codeForStep(secret: string, step: number): string {
   return generateSync({ secret, epoch: step * TOTP_PERIOD_SECONDS });
}

/**
 * Verify a user-entered code. Returns the matched time step, or
 * null when the code matches no step in the ±1 window. The
 * caller MUST persist the returned step through the guarded
 * update before treating the code as accepted — this function
 * alone does not consume anything.
 */
export function verifyTotpCode(
   secret: string,
   code: unknown,
   nowMs: number = Date.now(),
): number | null {
   if (typeof code !== "string") return null;
   const normalized = code.replace(/\s+/g, "");
   if (!/^\d{6}$/.test(normalized)) return null;
   const step = currentTotpStep(nowMs);
   for (const candidate of [step - 1, step, step + 1]) {
      const expected = codeForStep(secret, candidate);
      const a = Buffer.from(expected);
      const b = Buffer.from(normalized);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
         return candidate;
      }
   }
   return null;
}

/* ------------------------------------------------------------------ */
/* Recovery codes                                                      */
/* ------------------------------------------------------------------ */

// No ambiguous characters (I, L, O, 0, 1 are excluded).
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): string[] {
   const codes: string[] = [];
   for (let i = 0; i < count; i++) {
      const bytes = crypto.randomBytes(8);
      let raw = "";
      for (const byte of bytes) raw += RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
      codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
   }
   return codes;
}

/** Canonical form for comparison: uppercase, no dashes/spaces. */
export function normalizeRecoveryCode(code: unknown): string {
   return typeof code === "string" ? code.toUpperCase().replace(/[-\s]+/g, "") : "";
}

export async function hashRecoveryCode(code: string): Promise<string> {
   return bcrypt.hash(normalizeRecoveryCode(code), 12);
}

/**
 * Find the unused recovery-code row matching a presented code
 * for this user, or null. bcrypt hashes are salted, so each
 * stored hash must be compared individually (≤10 rows).
 */
export async function findMatchingRecoveryCode(
   userId: string,
   presentedCode: unknown,
): Promise<{ id: string } | null> {
   const normalized = normalizeRecoveryCode(presentedCode);
   if (normalized.length !== 8) return null;
   const rows = await prisma.twoFactorRecoveryCode.findMany({
      where: { userId, usedAt: null },
      select: { id: true, codeHash: true },
   });
   for (const row of rows) {
      if (await bcrypt.compare(normalized, row.codeHash)) {
         return { id: row.id };
      }
   }
   return null;
}

/**
 * Hash recovery codes for storage. Deliberately a SEPARATE step
 * from replaceRecoveryCodes: bcrypt at cost 12 takes hundreds of
 * milliseconds per code, and doing that work inside the caller's
 * interactive transaction blows Prisma's 5-second transaction
 * timeout (found in Phase E5 live QA). Hash FIRST, transact SECOND.
 */
export async function hashRecoveryCodes(plaintextCodes: string[]): Promise<string[]> {
   return Promise.all(plaintextCodes.map((code) => hashRecoveryCode(code)));
}

/** Replace ALL of a user's recovery codes with pre-hashed ones. */
export async function replaceRecoveryCodes(
   tx: { twoFactorRecoveryCode: Pick<typeof prisma.twoFactorRecoveryCode, "deleteMany" | "createMany"> },
   userId: string,
   codeHashes: string[],
): Promise<void> {
   await tx.twoFactorRecoveryCode.deleteMany({ where: { userId } });
   await tx.twoFactorRecoveryCode.createMany({
      data: codeHashes.map((codeHash) => ({ userId, codeHash })),
   });
}

/* ------------------------------------------------------------------ */
/* Login challenges                                                    */
/* ------------------------------------------------------------------ */

export interface ChallengeContext {
   challenge: { id: string; userId: string; failedAttempts: number };
   user: { id: string; email: string; name: string | null; roleName: string | null };
}

/**
 * Create a challenge row for a user who just passed the password
 * step. Also performs the opportunistic cleanup of that user's
 * dead challenges (expired or consumed), so no scheduled job is
 * needed. Returns the jti to embed in the challenge JWT; only
 * its SHA-256 is stored.
 */
export async function createChallenge(userId: string): Promise<{ jti: string; expiresAt: Date }> {
   const now = new Date();
   await prisma.twoFactorChallenge.deleteMany({
      where: {
         userId,
         OR: [{ expiresAt: { lt: now } }, { consumedAt: { not: null } }],
      },
   });
   const jti = crypto.randomUUID();
   const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
   await prisma.twoFactorChallenge.create({
      data: { userId, tokenHash: sha256Hex(jti), expiresAt },
   });
   return { jti, expiresAt };
}

/**
 * The binding check (final E5 clarification): the challenge JWT,
 * its database record, and the LIVE user state must all agree
 * before any code is examined. Returns null — indistinguishably —
 * when the record is missing, the subject does not match, the
 * user is gone / not ACTIVE / no longer 2FA-enabled, or the
 * challenge is expired, consumed, or out of attempts.
 */
export async function getChallengeContext(
   jti: string,
   subject: unknown,
): Promise<ChallengeContext | null> {
   if (typeof subject !== "string" || !subject) return null;
   const challenge = await prisma.twoFactorChallenge.findUnique({
      where: { tokenHash: sha256Hex(jti) },
   });
   if (!challenge) return null;
   if (challenge.userId !== subject) return null;
   if (challenge.consumedAt) return null;
   if (challenge.expiresAt.getTime() <= Date.now()) return null;
   if (challenge.failedAttempts >= MAX_CHALLENGE_ATTEMPTS) return null;
   const user = await prisma.user.findUnique({
      where: { id: challenge.userId },
      select: {
         id: true,
         email: true,
         name: true,
         status: true,
         twoFactorEnabled: true,
         role: { select: { name: true } },
      },
   });
   if (!user) return null;
   if (user.status !== "ACTIVE") return null;
   if (!user.twoFactorEnabled) return null;
   return {
      challenge: { id: challenge.id, userId: challenge.userId, failedAttempts: challenge.failedAttempts },
      user: { id: user.id, email: user.email, name: user.name, roleName: user.role?.name ?? null },
   };
}

/**
 * Record one failed attempt. The guarded update cannot touch an
 * expired, consumed, or exhausted challenge (final E5
 * clarification), so late/concurrent failures are no-ops.
 */
export async function recordChallengeFailure(challengeId: string): Promise<void> {
   await prisma.twoFactorChallenge.updateMany({
      where: {
         id: challengeId,
         consumedAt: null,
         failedAttempts: { lt: MAX_CHALLENGE_ATTEMPTS },
         expiresAt: { gt: new Date() },
      },
      data: { failedAttempts: { increment: 1 } },
   });
}

/**
 * Success path for a TOTP code: consume the challenge AND
 * advance the replay step in ONE transaction. Returns false —
 * with nothing persisted — when either guarded update loses its
 * race (challenge already consumed/dead, or the step was
 * already spent: a replay).
 */
export async function completeTotpChallenge(
   challengeId: string,
   userId: string,
   matchedStep: number,
): Promise<boolean> {
   try {
      await prisma.$transaction(async (tx) => {
         const consumed = await tx.twoFactorChallenge.updateMany({
            where: {
               id: challengeId,
               consumedAt: null,
               failedAttempts: { lt: MAX_CHALLENGE_ATTEMPTS },
               expiresAt: { gt: new Date() },
            },
            data: { consumedAt: new Date() },
         });
         if (consumed.count !== 1) throw new Error("challenge-dead");
         const advanced = await tx.user.updateMany({
            where: {
               id: userId,
               twoFactorEnabled: true,
               OR: [
                  { totpLastUsedStep: null },
                  { totpLastUsedStep: { lt: BigInt(matchedStep) } },
               ],
            },
            data: { totpLastUsedStep: BigInt(matchedStep) },
         });
         if (advanced.count !== 1) throw new Error("totp-replay");
      });
      return true;
   } catch {
      return false;
   }
}

/**
 * Success path for a recovery code: consume the challenge AND
 * spend the code in ONE transaction — both or neither.
 */
export async function completeRecoveryChallenge(
   challengeId: string,
   recoveryCodeId: string,
): Promise<boolean> {
   try {
      await prisma.$transaction(async (tx) => {
         const consumed = await tx.twoFactorChallenge.updateMany({
            where: {
               id: challengeId,
               consumedAt: null,
               failedAttempts: { lt: MAX_CHALLENGE_ATTEMPTS },
               expiresAt: { gt: new Date() },
            },
            data: { consumedAt: new Date() },
         });
         if (consumed.count !== 1) throw new Error("challenge-dead");
         const spent = await tx.twoFactorRecoveryCode.updateMany({
            where: { id: recoveryCodeId, usedAt: null },
            data: { usedAt: new Date() },
         });
         if (spent.count !== 1) throw new Error("recovery-spent");
      });
      return true;
   } catch {
      return false;
   }
}
