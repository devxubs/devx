import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, tokenVersionMatches } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";

export async function GET(request: NextRequest) {
   const session = getSessionUser(request);
   if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }

   const user = await prisma.user.findUnique({
      where: { id: session.id },
      select: {
         id: true,
         name: true,
         email: true,
         phoneNumber: true,
         address: true,
         image: true,
         status: true,
         // Phase E5: the owner's own 2FA state, shown in
         // Settings → Security. Not sensitive — it is a boolean
         // about the caller's own account.
         twoFactorEnabled: true,
         // Phase D1: read for the revocation check below; stripped
         // from the response before it is returned.
         tokenVersion: true,
         role: { select: { id: true, name: true, permissions: true } },
      },
   });

   if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
   }

   // Phase D1: this route uses the bare session check, so the
   // revocation comparison from getAuthContext is applied here
   // explicitly. A token invalidated by a password change /
   // admin reset ends the session probe the same way a suspended
   // account does — 401 plus a cleared cookie.
   if (!tokenVersionMatches(session.tv, user.tokenVersion)) {
      const response = NextResponse.json(
         {
            error: "Session no longer valid. Please sign in again.",
            code: "SESSION_REVOKED",
         },
         { status: 401 },
      );
      response.cookies.set("devx_token", "", {
         httpOnly: true,
         expires: new Date(0),
         path: "/",
      });
      return response;
   }

   // Phase 1 (S-2): a suspended/inactive account's unexpired token must
   // not keep a working session — /me is the client's session probe.
   if (user.status !== "ACTIVE") {
      const isSuspended = user.status === "SUSPENDED";
      const response = NextResponse.json(
         {
            error: isSuspended
               ? "Account suspended. Contact administrator."
               : "Account is not active",
            code: isSuspended ? "ACCOUNT_SUSPENDED" : "ACCOUNT_INACTIVE",
            status: user.status,
         },
         { status: 403 },
      );
      response.cookies.set("devx_token", "", {
         httpOnly: true,
         expires: new Date(0),
         path: "/",
      });
      return response;
   }

   const { tokenVersion: _tokenVersion, ...publicUser } = user;
   return NextResponse.json({
      user: {
         ...publicUser,
         // AUTH-UI-01 fix: never present a role-less account as an
         // administrator. Fall back to the neutral "Staff" label used
         // by the users API.
         role: user.role?.name || "Staff",
         roleDetails: user.role,
      },
   });
}
