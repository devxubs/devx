import { NextRequest, NextResponse } from "next/server";
import { getAuthContext, signToken, verifyPassword } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { logAuditStandalone, requestAuditContext } from "@src/lib/audit";
import { checkRateLimit, hitRateLimit, resetRateLimit } from "@src/lib/rateLimit";
import { decryptTotpSecret } from "@src/lib/totpCrypto";
import {
   findMatchingRecoveryCode,
   twoFactorDisableRateLimitKey,
   verifyTotpCode,
} from "@src/lib/totp";

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

/**
 * Phase E5: disable 2FA for the signed-in account. Requires BOTH
 * password re-authentication AND a current second factor (TOTP
 * code or an unused recovery code). One transaction clears the
 * secret and replay state, deletes every recovery code and
 * outstanding challenge, and bumps tokenVersion — all other
 * sessions die; the caller's cookie is re-issued.
 */
export async function POST(request: NextRequest) {
   const ctx = await getAuthContext(request);
   if (!ctx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }
   const rateKey = twoFactorDisableRateLimitKey(ctx.session.id);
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
         passwordHash: true,
         totpSecret: true,
         twoFactorEnabled: true,
         role: { select: { name: true } },
      },
   });
   if (!user || !user.twoFactorEnabled || !user.totpSecret) {
      return NextResponse.json(
         { error: "Two-factor authentication is not enabled" },
         { status: 400 },
      );
   }
   if (
      typeof body?.currentPassword !== "string" ||
      !user.passwordHash ||
      !(await verifyPassword(body.currentPassword, user.passwordHash))
   ) {
      hitRateLimit(rateKey, MAX_ATTEMPTS, WINDOW_MS);
      return NextResponse.json(
         { error: "Current password is incorrect" },
         { status: 400 },
      );
   }

   let factorOk = false;
   if (typeof body?.code === "string" && body.code) {
      try {
         const { plaintext } = decryptTotpSecret(user.totpSecret);
         factorOk = verifyTotpCode(plaintext, body.code) !== null;
      } catch {
         factorOk = false;
      }
   }
   if (!factorOk && typeof body?.recoveryCode === "string" && body.recoveryCode) {
      factorOk = (await findMatchingRecoveryCode(user.id, body.recoveryCode)) !== null;
   }
   if (!factorOk) {
      hitRateLimit(rateKey, MAX_ATTEMPTS, WINDOW_MS);
      return NextResponse.json({ error: "Invalid code" }, { status: 400 });
   }

   let newTokenVersion: number | null = null;
   await prisma.$transaction(async (tx) => {
      await tx.user.update({
         where: { id: user.id },
         data: {
            totpSecret: null,
            twoFactorEnabled: false,
            totpLastUsedStep: null,
            tokenVersion: { increment: 1 },
         },
      });
      await tx.twoFactorRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.twoFactorChallenge.deleteMany({ where: { userId: user.id } });
      const fresh = await tx.user.findUnique({
         where: { id: user.id },
         select: { tokenVersion: true },
      });
      newTokenVersion = fresh?.tokenVersion ?? null;
   });

   resetRateLimit(rateKey);
   await logAuditStandalone({
      actor: { id: user.id, label: user.name || user.email },
      action: "TWO_FACTOR_DISABLED",
      entityType: "USER",
      entityId: user.id,
      entityCustomId: user.customId,
      summary: `${user.name || user.email} disabled two-factor authentication`,
      ...requestAuditContext(request),
   });

   const response = NextResponse.json({ success: true });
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
