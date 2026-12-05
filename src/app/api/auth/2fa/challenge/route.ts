import { NextRequest, NextResponse } from "next/server";
import { signToken, verifyChallengeToken } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { logAuditStandalone, requestAuditContext } from "@src/lib/audit";
import { checkRateLimit, hitRateLimit, resetRateLimit } from "@src/lib/rateLimit";
import { decryptTotpSecret, encryptTotpSecret } from "@src/lib/totpCrypto";
import {
   completeRecoveryChallenge,
   completeTotpChallenge,
   findMatchingRecoveryCode,
   getChallengeContext,
   recordChallengeFailure,
   twoFactorChallengeRateLimitKey,
   verifyTotpCode,
} from "@src/lib/totp";

const ACCOUNT_MAX_ATTEMPTS = 20;
const WINDOW_MS = 15 * 60 * 1000;

function invalidCode() {
   return NextResponse.json({ error: "Invalid code" }, { status: 401 });
}

/**
 * Phase E5: the login second step. EVERY failure — bad token,
 * dead challenge, wrong code, replayed step, spent recovery
 * code — returns the identical generic 401, so the response
 * never reveals which check failed.
 *
 * Order of operations (final corrected design):
 *  1. Verify the challenge JWT, then bind it to its database
 *     record and the LIVE user state (getChallengeContext).
 *  2. Check the credential WITHOUT consuming anything.
 *  3. On success, consume the challenge + the credential
 *     (TOTP step or recovery code) in ONE transaction.
 *  4. On failure, record the attempt with the guarded
 *     increment — an expired/consumed/exhausted challenge can
 *     no longer be modified.
 * The session cookie is issued only after the transaction
 * commits, so exactly one request can ever win a challenge.
 */
export async function POST(request: NextRequest) {
   const body = await request.json().catch(() => null);
   const verified = verifyChallengeToken(body?.challengeToken);
   if (!verified) return invalidCode();

   const context = await getChallengeContext(verified.jti, verified.userId);
   if (!context) return invalidCode();
   const { challenge, user } = context;

   const rateKey = twoFactorChallengeRateLimitKey(user.id);
   if (!checkRateLimit(rateKey, ACCOUNT_MAX_ATTEMPTS, WINDOW_MS).allowed) {
      return NextResponse.json(
         { error: "Too many attempts. Please try again later." },
         { status: 429 },
      );
   }

   const fail = async (audit: boolean) => {
      await recordChallengeFailure(challenge.id);
      hitRateLimit(rateKey, ACCOUNT_MAX_ATTEMPTS, WINDOW_MS);
      if (audit) {
         await logAuditStandalone({
            actor: { id: null, label: user.email },
            action: "TWO_FACTOR_CHALLENGE_FAILED",
            entityType: "USER",
            entityId: user.id,
            entityCustomId: null,
            summary: `Failed two-factor challenge for ${user.email}`,
            ...requestAuditContext(request),
         });
      }
      return invalidCode();
   };

   const fullUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { totpSecret: true, tokenVersion: true, customId: true },
   });
   if (!fullUser?.totpSecret) return invalidCode();

   let usedRecoveryCode = false;
   if (typeof body?.code === "string" && body.code) {
      let matchedStep: number | null = null;
      try {
         const decrypted = decryptTotpSecret(fullUser.totpSecret);
         matchedStep = verifyTotpCode(decrypted.plaintext, body.code);
         if (matchedStep !== null && decrypted.underPreviousKey) {
            // Lazy key rotation: re-encrypt under the current key
            // on the next successful verification.
            await prisma.user.update({
               where: { id: user.id },
               data: { totpSecret: encryptTotpSecret(decrypted.plaintext) },
            });
         }
      } catch {
         matchedStep = null;
      }
      if (matchedStep === null) return fail(true);
      const won = await completeTotpChallenge(challenge.id, user.id, matchedStep);
      if (!won) return fail(true);
   } else if (typeof body?.recoveryCode === "string" && body.recoveryCode) {
      const match = await findMatchingRecoveryCode(user.id, body.recoveryCode);
      if (!match) return fail(true);
      const won = await completeRecoveryChallenge(challenge.id, match.id);
      if (!won) return fail(true);
      usedRecoveryCode = true;
   } else {
      return invalidCode();
   }

   resetRateLimit(rateKey);
   if (usedRecoveryCode) {
      await logAuditStandalone({
         actor: { id: user.id, label: user.name || user.email },
         action: "TWO_FACTOR_RECOVERY_USED",
         entityType: "USER",
         entityId: user.id,
         entityCustomId: fullUser.customId,
         summary: `${user.name || user.email} signed in with a two-factor recovery code`,
         ...requestAuditContext(request),
      });
   }
   await logAuditStandalone({
      actor: { id: user.id, label: user.name || user.email },
      action: "LOGIN",
      entityType: "USER",
      entityId: user.id,
      entityCustomId: fullUser.customId,
      summary: `${user.name || user.email} signed in (two-factor verified)`,
      ...requestAuditContext(request),
   });

   const token = signToken({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.roleName,
      tv: fullUser.tokenVersion,
   });
   const response = NextResponse.json({
      success: true,
      user: { id: user.id, email: user.email, name: user.name, role: user.roleName },
   });
   response.cookies.set("devx_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 7,
      path: "/",
   });
   return response;
}
