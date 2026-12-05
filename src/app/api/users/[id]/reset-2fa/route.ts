import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import {
   auditActorFromContext,
   logAuditStandalone,
   requestAuditContext,
} from "@src/lib/audit";
import { createUserNotification } from "@src/lib/notify";

// Same permission keys that gate the admin password reset in
// PUT /api/users/[id] and the D2 session revoke — a 2FA reset is
// the same class of user-management action, so it reuses the
// existing keys and no new permission is introduced.
const USER_UPDATE_KEYS = ["users", "user", "user_update", "user_view_user"];

/**
 * Phase E5: administrator-assisted 2FA reset — the lockout
 * recovery path. Destroys the target's secret, replay state,
 * recovery codes, and outstanding challenges; disables 2FA;
 * bumps tokenVersion (every target session dies immediately);
 * audit-logs BOTH identities; and notifies the target. The
 * secret and codes are destroyed, never read or revealed.
 *
 * Resetting your OWN 2FA here is rejected with a pointer to the
 * self-service flow, mirroring the D2 revoke-sessions rule.
 */
export async function POST(
   request: NextRequest,
   { params }: { params: Promise<{ id: string }> },
) {
   const gate = await requirePermission(request, USER_UPDATE_KEYS);
   if (gate instanceof NextResponse) return gate;

   const { id } = await params;
   if (id === gate.session.id) {
      return NextResponse.json(
         {
            error:
               "To reset your own two-factor authentication, use Settings → Security — your password and a current code are required there.",
         },
         { status: 400 },
      );
   }

   const target = await prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, name: true, customId: true, twoFactorEnabled: true },
   });
   if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
   }

   await prisma.$transaction(async (tx) => {
      await tx.user.update({
         where: { id: target.id },
         data: {
            totpSecret: null,
            twoFactorEnabled: false,
            totpLastUsedStep: null,
            tokenVersion: { increment: 1 },
         },
      });
      await tx.twoFactorRecoveryCode.deleteMany({ where: { userId: target.id } });
      await tx.twoFactorChallenge.deleteMany({ where: { userId: target.id } });
   });

   await logAuditStandalone({
      actor: auditActorFromContext(gate),
      action: "TWO_FACTOR_RESET",
      entityType: "USER",
      entityId: target.id,
      entityCustomId: target.customId,
      summary: `Two-factor authentication reset for ${target.email} by an administrator`,
      ...requestAuditContext(request),
   });

   await createUserNotification({
      userId: target.id,
      title: "Two-factor authentication reset",
      message:
         "An administrator has reset your two-factor authentication. It is now turned off — you can enable it again in Settings → Security.",
      category: "security.two_factor_reset",
      type: "warning",
      link: "/admin/settings?tab=security",
   });

   return NextResponse.json({ success: true });
}
