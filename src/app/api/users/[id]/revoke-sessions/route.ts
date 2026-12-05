import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import {
   auditActorFromContext,
   logAuditStandalone,
   requestAuditContext,
} from "@src/lib/audit";

// Same permission keys that gate the admin password reset in
// PUT /api/users/[id] — session revocation is the same class of
// user-management action, so it reuses the existing keys and no
// new permission is introduced.
const USER_UPDATE_KEYS = ["users", "user", "user_update", "user_view_user"];

/**
 * Revoke every session of another account (Phase D2.2) — the
 * administrator's compromise-response tool. Bumps the target's
 * tokenVersion atomically; the target's existing tokens are
 * rejected with SESSION_REVOKED on their next call (Phase D1),
 * and the target can sign in again immediately with their
 * (unchanged) password.
 *
 * Revoking your OWN sessions through this endpoint is rejected
 * with a pointer to the self-service flow, mirroring the
 * self-password-change rule in PUT /api/users/[id].
 */
export async function POST(
   request: NextRequest,
   { params }: { params: Promise<{ id: string }> },
) {
   const gate = await requirePermission(request, USER_UPDATE_KEYS);
   if (gate instanceof NextResponse) return gate;

   const { id } = await params;

   const target = await prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, customId: true },
   });
   if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
   }

   if (target.id === gate.userId) {
      return NextResponse.json(
         {
            error:
               "To revoke your own sessions, use Settings → Security — Log Out All Devices.",
         },
         { status: 400 },
      );
   }

   try {
      await prisma.user.update({
         where: { id: target.id },
         data: { tokenVersion: { increment: 1 } },
      });
   } catch {
      return NextResponse.json(
         { error: "Could not revoke sessions" },
         { status: 500 },
      );
   }

   await logAuditStandalone({
      actor: auditActorFromContext(gate),
      action: "SESSIONS_REVOKED",
      entityType: "USER",
      entityId: target.id,
      entityCustomId: target.customId,
      summary: `Sessions revoked for ${target.email} by an administrator`,
      ...requestAuditContext(request),
   });

   return NextResponse.json({ success: true });
}
