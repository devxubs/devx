import { NextRequest, NextResponse } from "next/server";
import { getAuthContext } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import {
   auditActorFromContext,
   logAuditStandalone,
   requestAuditContext,
} from "@src/lib/audit";

/**
 * Log out of ALL devices (Phase D2.1).
 *
 * Bumps the caller's tokenVersion atomically — every existing
 * token for the account, including the one that made this
 * request, stops matching the account's current version and is
 * rejected with SESSION_REVOKED on its next call (Phase D1).
 * The current cookie is cleared in the response, so this
 * browser is signed out too; the client returns to /auth.
 *
 * The gate is getAuthContext, which means the request must
 * carry a currently valid session for an ACTIVE account whose
 * token version still matches — a replayed request with the
 * just-revoked cookie fails authentication and cannot bump
 * the version a second time.
 */
export async function POST(request: NextRequest) {
   const ctx = await getAuthContext(request);
   if (!ctx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }

   try {
      await prisma.user.update({
         where: { id: ctx.userId },
         data: { tokenVersion: { increment: 1 } },
      });
   } catch {
      return NextResponse.json(
         { error: "Could not sign out all devices" },
         { status: 500 },
      );
   }

   // Standalone audit: written after the bump, and it can never
   // fail the request — the sessions are already revoked.
   await logAuditStandalone({
      actor: auditActorFromContext(ctx),
      action: "SESSIONS_REVOKED",
      entityType: "USER",
      entityId: ctx.userId,
      entityCustomId: null,
      summary: "Signed out of all devices",
      ...requestAuditContext(request),
   });

   const response = NextResponse.json({ success: true });
   response.cookies.set("devx_token", "", {
      httpOnly: true,
      expires: new Date(0),
      path: "/",
   });
   return response;
}
