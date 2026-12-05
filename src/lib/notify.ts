/**
 * Server-side notification producers (Global Preferences
 * upgrade, 2026-12-05).
 *
 * One shared helper so every real event source creates its
 * broadcast notification the same way: recorded in the existing
 * Notification model with the event-registry key as the
 * category (src/lib/notificationPrefs.ts), delivered according
 * to the global + per-event preferences by the Header poller.
 *
 * Notifications must never break the operation that produced
 * them — every create is wrapped and failures are swallowed,
 * exactly like the stock engine's low-stock alerts.
 */
import { prisma } from "@src/lib/prisma";
import { resolveSecurityAlertConfig } from "@src/lib/securityAlerts";

export interface BroadcastNotificationInput {
   title: string;
   message: string;
   /** Event-registry key (e.g. "order.created") or a legacy
    * category string ("Inventory", "Chat", "System"). */
   category: string;
   type?: "info" | "success" | "warning" | "error";
   link?: string | null;
}

export async function createBroadcastNotification(
   input: BroadcastNotificationInput,
): Promise<void> {
   try {
      await prisma.notification.create({
         data: {
            userId: null, // broadcast to all staff
            title: input.title,
            message: input.message,
            category: input.category,
            type: input.type ?? "info",
            link: input.link ?? null,
         },
      });
   } catch {
      // A failed notification never fails the business operation.
   }
}

const ORDER_STATUS_NOTIFICATIONS: Record<
   string,
   { category: string; title: string; verb: string; type: "info" | "success" | "warning" | "error" }
> = {
   CONFIRMED: { category: "order.confirmed", title: "Order confirmed", verb: "was confirmed", type: "info" },
   PROCESSING: { category: "order.processing", title: "Order processing", verb: "moved to Processing", type: "info" },
   SHIPPED: { category: "order.shipped", title: "Order shipped", verb: "was shipped", type: "info" },
   DELIVERED: { category: "order.delivered", title: "Order delivered", verb: "was delivered", type: "success" },
   CANCELLED: { category: "order.cancelled", title: "Order cancelled", verb: "was cancelled", type: "warning" },
};

/**
 * The notification for an order status transition, or null when
 * the transition has no event (same status, or a custom status —
 * custom statuses are lifecycle-neutral by design and never
 * notify). Call only when the status actually changed and the
 * update has succeeded.
 */
export function orderStatusNotification(
   nextStatus: unknown,
   previousStatus: unknown,
): { category: string; title: string; verb: string; type: "info" | "success" | "warning" | "error" } | null {
   if (typeof nextStatus !== "string" || !nextStatus) return null;
   if (nextStatus === previousStatus) return null;
   return ORDER_STATUS_NOTIFICATIONS[nextStatus] ?? null;
}

// ─────────────────────────────────────────────
// Security notifications (Phase C4)
//
// Targeted, never broadcast: a password change concerns exactly
// one account owner, and a failed-sign-in burst concerns the
// administrators who can suspend the account. Rows are ordinary
// Notification records with the registry event key as category,
// so the existing per-event preferences, Header delivery and
// drawer history apply unchanged. No credential material is ever
// placed in a title or message.

export interface UserNotificationInput extends BroadcastNotificationInput {
   userId: string;
}

export async function createUserNotification(
   input: UserNotificationInput,
): Promise<void> {
   try {
      await prisma.notification.create({
         data: {
            userId: input.userId,
            title: input.title,
            message: input.message,
            category: input.category,
            type: input.type ?? "info",
            link: input.link ?? null,
         },
      });
   } catch {
      // A failed notification never fails the business operation.
   }
}

/**
 * The account owner is told whenever their password changes —
 * by themselves (a confirmation that also exposes a change they
 * did NOT make) or by an administrator's reset.
 */
export async function notifyPasswordChanged(
   user: { id: string },
   opts: { byAdmin: boolean },
): Promise<void> {
   await createUserNotification({
      userId: user.id,
      title: "Password changed",
      message: opts.byAdmin
         ? "An administrator reset your password. If you did not request this, contact an administrator."
         : "Your password was changed. If this wasn't you, contact an administrator immediately.",
      category: "security.password_changed",
      type: opts.byAdmin ? "warning" : "info",
      link: "/admin/settings?tab=security",
   });
}

/** Administrator accounts: the System Admin role, or any role
 * whose permission map grants "all" — the same test
 * getAuthContext uses for isAdmin. */
export async function findAdminUserIds(): Promise<string[]> {
   const users = await prisma.user.findMany({
      where: { status: "ACTIVE" },
      select: {
         id: true,
         role: { select: { name: true, permissions: true } },
      },
   });
   return users
      .filter((u) => {
         if (!u.role) return false;
         if (u.role.name === "System Admin") return true;
         const perms = u.role.permissions as Record<string, unknown> | null;
         return Boolean(perms && typeof perms === "object" && perms["all"] === true);
      })
      .map((u) => u.id);
}

/** accountId → last alert time (ms). Per-process, like the login
 * rate limiter: a restart can allow one extra alert, never a
 * flood, because the threshold count itself comes from the
 * durable audit log. */
const failedLoginAlertedAt = new Map<string, number>();

/**
 * Called from the login route AFTER the LOGIN_FAILED audit row
 * for a known account has been written. Counts that account's
 * failures inside the configured window (Settings → Security);
 * when the count reaches the threshold, the administrators get
 * ONE alert per account per window. Never throws — it runs on
 * the authentication path and must not affect it.
 */
export async function maybeNotifyRepeatedFailedLogins(user: {
   id: string;
   email: string;
}): Promise<void> {
   try {
      const settings = await prisma.storeSetting.findUnique({
         where: { id: "default" },
         select: { customConfig: true },
      });
      const config = resolveSecurityAlertConfig(settings?.customConfig);
      const windowMs = config.failedLoginWindowMinutes * 60 * 1000;
      const now = Date.now();

      const lastAlerted = failedLoginAlertedAt.get(user.id) ?? 0;
      if (now - lastAlerted < windowMs) return; // already alerted this window

      const failures = await prisma.auditLog.count({
         where: {
            action: "LOGIN_FAILED",
            entityType: "USER",
            entityId: user.id,
            createdAt: { gte: new Date(now - windowMs) },
         },
      });
      if (failures < config.failedLoginThreshold) return;

      const adminIds = await findAdminUserIds();
      if (adminIds.length === 0) return;

      failedLoginAlertedAt.set(user.id, now);
      // Lazy eviction, mirroring the rate limiter's buckets.
      for (const [key, at] of failedLoginAlertedAt) {
         if (now - at >= windowMs) failedLoginAlertedAt.delete(key);
      }

      for (const adminId of adminIds) {
         await createUserNotification({
            userId: adminId,
            title: "Repeated failed sign-ins",
            message: `${failures} failed sign-in attempts for ${user.email} in the last ${config.failedLoginWindowMinutes} minutes. If this isn't them, consider suspending the account.`,
            category: "security.failed_logins",
            type: "error",
            link: "/admin/audit-logs",
         });
      }
   } catch {
      // Security alerting must never break authentication.
   }
}
