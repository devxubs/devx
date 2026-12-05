import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { resolveNotificationPrefs } from "@src/lib/notificationPrefs";

export async function GET(request: NextRequest) {
   const sessionGate = await requireActiveSession(request);
   if (sessionGate instanceof NextResponse) return sessionGate;
   const session = sessionGate.session;

   try {
      // NOTIF-01 fix: notifications are per-user. A user sees their own
      // notifications plus broadcasts (userId = null, e.g. low-stock
      // alerts) — never other users' private notifications. The unread
      // count uses the same scope so the badge can stay in sync.
      const visibilityScope = {
         OR: [{ userId: session.id }, { userId: null }],
      };

      // Notification retention (2026-12-04): when the store set a
      // retention period in the notification globals, read
      // notifications older than it are deleted opportunistically
      // on this poll. Best-effort — a cleanup failure never blocks
      // the list itself. Unread notifications are never deleted.
      try {
         const setting = await prisma.storeSetting.findUnique({
            where: { id: "default" },
            select: { customConfig: true },
         });
         const retentionDays = resolveNotificationPrefs(
            setting?.customConfig,
         ).globals.retentionDays;
         if (retentionDays !== null) {
            const cutoff = new Date(
               Date.now() - retentionDays * 24 * 60 * 60 * 1000,
            );
            await prisma.notification.deleteMany({
               where: {
                  ...visibilityScope,
                  isRead: true,
                  createdAt: { lt: cutoff },
               },
            });
         }
      } catch {
         // Retention is housekeeping — ignore failures.
      }

      const [notifications, unreadCount] = await Promise.all([
         prisma.notification.findMany({
            where: visibilityScope,
            orderBy: { createdAt: "desc" },
            take: 50,
         }),
         prisma.notification.count({
            where: { ...visibilityScope, isRead: false, isArchived: false },
         }),
      ]);

      return NextResponse.json({
         notifications,
         unreadCount,
      });
   } catch {
      return NextResponse.json({ error: "Failed to fetch notifications" }, { status: 500 });
   }
}

export async function POST(request: NextRequest) {
   const sessionGate = await requireActiveSession(request);
   if (sessionGate instanceof NextResponse) return sessionGate;
   const session = sessionGate.session;
   // Phase E1 (M1): administrators (the isAdmin definition from
   // getAuthContext — System Admin role or permissions.all) may
   // also remove BROADCAST notifications; regular staff may only
   // remove their own. Read/archive actions below keep the
   // shared visibility scope: a broadcast's isRead flag is a
   // single field on a single shared row, so one user's read
   // state is unavoidably every user's — that is the documented
   // model, NOT per-user receipts. True per-user broadcast read
   // state requires a NotificationRecipient table (a separate
   // schema proposal); until then only the DESTRUCTIVE actions
   // are restricted, since those erase the row for everyone.
   const canModerateBroadcasts = sessionGate.isAdmin;

   try {
      const body = await request.json();
      const { action, id, title, message, category, type, link } = body;

      // NOTIF-01 fix: every mutation is scoped to notifications the
      // caller may see (their own or broadcasts).
      const visibilityScope = {
         OR: [{ userId: session.id }, { userId: null }],
      };

      if (action === "mark_all_read") {
         await prisma.notification.updateMany({
            where: { ...visibilityScope, isRead: false },
            data: { isRead: true },
         });
         return NextResponse.json({ message: "All notifications marked as read" });
      }

      if (action === "clear_read") {
         // Delete every READ notification the caller may remove:
         // their own — plus broadcasts for administrators only
         // (Phase E1, M1). A regular staff account can no longer
         // erase shared broadcasts for the whole store. Unread
         // notifications are never touched.
         const { count } = await prisma.notification.deleteMany({
            where: canModerateBroadcasts
               ? { ...visibilityScope, isRead: true }
               : { userId: session.id, isRead: true },
         });
         return NextResponse.json({ message: "Read notifications cleared", count });
      }

      if (action === "toggle_read" && id) {
         const notif = await prisma.notification.findFirst({
            where: { id, ...visibilityScope },
         });
         if (!notif) return NextResponse.json({ error: "Notification not found" }, { status: 404 });
         const updated = await prisma.notification.update({
            where: { id },
            data: { isRead: !notif.isRead },
         });
         return NextResponse.json(updated);
      }

      if (action === "toggle_archive" && id) {
         const notif = await prisma.notification.findFirst({
            where: { id, ...visibilityScope },
         });
         if (!notif) return NextResponse.json({ error: "Notification not found" }, { status: 404 });
         const updated = await prisma.notification.update({
            where: { id },
            data: { isArchived: !notif.isArchived },
         });
         return NextResponse.json(updated);
      }

      if (action === "delete" && id) {
         const notif = await prisma.notification.findFirst({
            where: { id, ...visibilityScope },
         });
         if (!notif) return NextResponse.json({ error: "Notification not found" }, { status: 404 });
         // Phase E1 (M1): deleting a broadcast removes it for
         // EVERY user — administrators only. Staff can always
         // delete their own targeted notifications.
         if (notif.userId === null && !canModerateBroadcasts) {
            return NextResponse.json(
               { error: "Broadcast notifications can only be deleted by an administrator" },
               { status: 403 },
            );
         }
         await prisma.notification.delete({ where: { id } });
         return NextResponse.json({ message: "Notification deleted" });
      }

      if (title && message) {
         const created = await prisma.notification.create({
            data: {
               title: title.trim(),
               message: message.trim(),
               category: category || "System",
               type: type || "info",
               link: link || null,
               isRead: false,
               userId: session.id,
            },
         });
         return NextResponse.json(created, { status: 201 });
      }

      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
   } catch {
      return NextResponse.json({ error: "Failed to process notification action" }, { status: 500 });
   }
}
