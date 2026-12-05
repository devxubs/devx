import { NextRequest, NextResponse } from "next/server";
import { getAuthContext, signToken } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { logAuditStandalone, requestAuditContext } from "@src/lib/audit";
import { checkRateLimit, hitRateLimit, resetRateLimit } from "@src/lib/rateLimit";
import { decryptTotpSecret, encryptTotpSecret } from "@src/lib/totpCrypto";
import {
   generateRecoveryCodes,
   hashRecoveryCodes,
   replaceRecoveryCodes,
   twoFactorSetupRateLimitKey,
   verifyTotpCode,
} from "@src/lib/totp";

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

/**
 * Phase E5: confirm enrollment with a live TOTP code. On success,
 * in ONE transaction: the flag flips on, the matched step is
 * consumed into totpLastUsedStep (so this very code cannot be
 * replayed at the first login), 10 recovery codes are created
 * (bcrypt hashes only), and tokenVersion is bumped — every other
 * session dies; the caller's cookie is re-issued so the
 * enrolling session survives. The plaintext recovery codes are
 * returned in this response and never again.
 */
export async function POST(request: NextRequest) {
   const ctx = await getAuthContext(request);
   if (!ctx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }
   const rateKey = twoFactorSetupRateLimitKey(ctx.session.id);
   if (!checkRateLimit(rateKey, MAX_ATTEMPTS, WINDOW_MS).allowed) {
      return NextResponse.json(
         { error: "Too many attempts. Please try again later." },
         { status: 429 },
      );
   }

   const body = await request.json().catch(() => null);
   const user = await prisma.user.findUnique({
      where: { id: ctx.session.id },
      select: {
         id: true,
         email: true,
         name: true,
         customId: true,
         totpSecret: true,
         twoFactorEnabled: true,
         totpLastUsedStep: true,
         role: { select: { name: true } },
      },
   });
   if (!user || !user.totpSecret || user.twoFactorEnabled) {
      return NextResponse.json(
         { error: "No two-factor enrollment is in progress" },
         { status: 400 },
      );
   }

   let secret: string;
   let reEncrypt: string | null = null;
   try {
      const decrypted = decryptTotpSecret(user.totpSecret);
      secret = decrypted.plaintext;
      if (decrypted.underPreviousKey) reEncrypt = encryptTotpSecret(secret);
   } catch {
      return NextResponse.json(
         { error: "Two-factor authentication is unavailable on this server" },
         { status: 500 },
      );
   }

   const matchedStep = verifyTotpCode(secret, body?.code);
   if (matchedStep === null) {
      hitRateLimit(rateKey, MAX_ATTEMPTS, WINDOW_MS);
      return NextResponse.json({ error: "Invalid code" }, { status: 400 });
   }

   const recoveryCodes = generateRecoveryCodes();
   // Hash BEFORE the transaction opens — bcrypt work inside an
   // interactive transaction can exceed its 5s timeout.
   const recoveryHashes = await hashRecoveryCodes(recoveryCodes);
   let newTokenVersion: number | null = null;
   try {
      await prisma.$transaction(async (tx) => {
         const enabled = await tx.user.updateMany({
            where: {
               id: user.id,
               twoFactorEnabled: false,
               OR: [
                  { totpLastUsedStep: null },
                  { totpLastUsedStep: { lt: BigInt(matchedStep) } },
               ],
            },
            data: {
               twoFactorEnabled: true,
               totpLastUsedStep: BigInt(matchedStep),
               tokenVersion: { increment: 1 },
               ...(reEncrypt ? { totpSecret: reEncrypt } : {}),
            },
         });
         if (enabled.count !== 1) throw new Error("enable-race");
         await replaceRecoveryCodes(tx, user.id, recoveryHashes);
         const fresh = await tx.user.findUnique({
            where: { id: user.id },
            select: { tokenVersion: true },
         });
         newTokenVersion = fresh?.tokenVersion ?? null;
      });
   } catch {
      return NextResponse.json({ error: "Invalid code" }, { status: 400 });
   }

   resetRateLimit(rateKey);
   await logAuditStandalone({
      actor: { id: user.id, label: user.name || user.email },
      action: "TWO_FACTOR_ENABLED",
      entityType: "USER",
      entityId: user.id,
      entityCustomId: user.customId,
      summary: `${user.name || user.email} enabled two-factor authentication`,
      ...requestAuditContext(request),
   });

   const response = NextResponse.json({ recoveryCodes });
   if (newTokenVersion !== null) {
      const token = signToken({
         id: user.id,
         email: user.email,
         name: user.name,
         role: user.role?.name || null,
         tv: newTokenVersion,
      });
      response.cookies.set("devx_token", token, {
         httpOnly: true,
         secure: process.env.NODE_ENV === "production",
         sameSite: "lax",
         maxAge: 60 * 60 * 24 * 7,
         path: "/",
      });
   }
   return response;
}
