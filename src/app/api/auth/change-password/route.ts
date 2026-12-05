import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@src/lib/prisma";
import {
   getSessionUser,
   hashPassword,
   signToken,
   tokenVersionMatches,
   validatePassword,
   verifyPassword,
} from "@src/lib/auth";
import { logAuditStandalone, requestAuditContext } from "@src/lib/audit";
import { notifyPasswordChanged } from "@src/lib/notify";

/**
 * Self-service password change (Phase C1).
 *
 * The only self-service password path in the app: the caller must
 * hold a valid session AND prove knowledge of the current
 * password before the new one is accepted. The new password goes
 * through the shared policy (Phase C2) and the existing bcrypt
 * helper. The change is audit-logged (PASSWORD_CHANGE) with no
 * password material anywhere in the row, the response, or logs.
 *
 * Note (Phase D1): a successful change also bumps the
 * account's tokenVersion in the same update, invalidating
 * every OTHER session for the account; this session's cookie
 * is re-issued at the new version so the caller stays signed
 * in here.
 */
export async function POST(request: NextRequest) {
   const session = getSessionUser(request);
   if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }

   try {
      const body = await request.json().catch(() => null);
      const currentPassword = body?.currentPassword;
      const newPassword = body?.newPassword;
      const confirmPassword = body?.confirmPassword;

      if (!currentPassword || !newPassword || !confirmPassword) {
         return NextResponse.json(
            {
               error:
                  "Current password, new password, and confirmation are all required",
            },
            { status: 400 },
         );
      }

      if (newPassword !== confirmPassword) {
         return NextResponse.json(
            { error: "New password and confirmation do not match" },
            { status: 400 },
         );
      }

      const passwordError = validatePassword(newPassword);
      if (passwordError) {
         return NextResponse.json({ error: passwordError }, { status: 400 });
      }

      const user = await prisma.user.findUnique({
         where: { id: session.id },
         include: { role: true },
      });
      if (!user || !user.passwordHash) {
         return NextResponse.json(
            { error: "Account not found" },
            { status: 404 },
         );
      }

      // Phase D1: this route uses the bare session check, so the
      // revocation comparison from getAuthContext is applied
      // here explicitly — a token invalidated by an earlier
      // password change / admin reset cannot change the
      // password again.
      if (!tokenVersionMatches(session.tv, user.tokenVersion)) {
         return NextResponse.json(
            {
               error: "Session no longer valid. Please sign in again.",
               code: "SESSION_REVOKED",
            },
            { status: 401 },
         );
      }

      // A suspended / deactivated account must not be able to
      // rotate its credential even with an unexpired token (the
      // same rule /api/auth/me enforces for the session probe).
      if (user.status !== "ACTIVE") {
         return NextResponse.json(
            { error: "Account is not active. Contact administrator." },
            { status: 403 },
         );
      }

      const currentMatches = await verifyPassword(
         String(currentPassword),
         user.passwordHash,
      );
      if (!currentMatches) {
         // Deliberately 400, not 401: the session is valid, one
         // field is wrong — a 401 here could make client code
         // treat it as an expired session and log the user out.
         return NextResponse.json(
            { error: "Current password is incorrect" },
            { status: 400 },
         );
      }

      const passwordHash = await hashPassword(String(newPassword));
      // Phase D1: the version bump is part of the SAME update —
      // atomic at the row level, so every other session for this
      // account is invalidated by the password change itself,
      // with no window where the new password is live but the
      // old tokens still work.
      const updated = await prisma.user.update({
         where: { id: user.id },
         data: { passwordHash, tokenVersion: { increment: 1 } },
      });

      await logAuditStandalone({
         actor: { id: user.id, label: user.name || user.email },
         action: "PASSWORD_CHANGE",
         entityType: "USER",
         entityId: user.id,
         entityCustomId: user.customId,
         summary: `${user.name || user.email} changed their password`,
         ...requestAuditContext(request),
      });

      // Phase C4: the owner is notified of the change (a
      // confirmation for them — and the tripwire if the change
      // was not theirs). Targeted, never broadcast.
      await notifyPasswordChanged(user, { byAdmin: false });

      // Phase D1: re-issue THIS session's cookie at the new
      // version — the user just proved their current password,
      // so they stay signed in here while every other session
      // for the account was invalidated by the bump above.
      const response = NextResponse.json({ success: true }, { status: 200 });
      response.cookies.set(
         "devx_token",
         signToken({
            id: user.id,
            email: user.email,
            name: user.name,
            role: user.role?.name || null,
            tv: updated.tokenVersion,
         }),
         {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            maxAge: 60 * 60 * 24 * 7,
            path: "/",
         },
      );
      return response;
   } catch {
      return NextResponse.json(
         { error: "Internal server error during password change" },
         { status: 500 },
      );
   }
}
