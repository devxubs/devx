import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import {
   logAudit,
   auditActorFromContext,
   requestAuditContext,
} from "@src/lib/audit";
import {
   CHAT_AUTOMATIONS_KEY,
   buildNextChatAutomations,
   parseChatAutomations,
   validateChatAutomationsGroups,
   type ChatAutomationsConfig,
   type ChatAutomationsGroups,
} from "@src/lib/chatAutomations";

/**
 * Chat Automations configuration API — Phase B.
 *
 * The ONLY writer of customConfig.chatAutomations. The
 * generic settings save preserves the stored value (see
 * src/app/api/settings/route.ts), so a stale Settings tab
 * can never overwrite this configuration.
 *
 * Access: the existing settings-update permission —
 * the exact candidate list the generic settings PUT gate
 * uses. Conversation membership and chat group admin status
 * (Conversation.adminIds) grant NOTHING here.
 *
 * Writes are version-checked INSIDE one transaction that
 * first takes a row lock (SELECT … FOR UPDATE) on the
 * singleton StoreSetting row: two concurrent writes with
 * the same baseVersion serialize on the lock, the second
 * re-reads the incremented version and fails with 409.
 * Actor identity and timestamps are server-derived; the
 * client's baseVersion is a concurrency token, never an
 * authoritative value.
 */

const SETTINGS_UPDATE_CANDIDATES = [
   "settings",
   "setting",
   "setting_update_setting",
   "setting_update",
];

async function loadGroupConversations(ids?: string[]) {
   return prisma.conversation.findMany({
      where: { type: "group", ...(ids ? { id: { in: ids } } : {}) },
      select: { id: true, name: true, members: true },
      orderBy: { updatedAt: "desc" },
   });
}

/** Drop entries whose conversation is gone or not a group —
 *  orphaned configuration never grants anything. */
function pruneToGroups(
   groups: ChatAutomationsGroups,
   validIds: Set<string>,
): ChatAutomationsGroups {
   const out: ChatAutomationsGroups = {};
   for (const [id, value] of Object.entries(groups)) {
      if (validIds.has(id)) out[id] = value;
   }
   return out;
}

function publicConfig(config: ChatAutomationsConfig, groups: ChatAutomationsGroups) {
   return {
      version: config.version,
      groups,
      history: config.history.map(({ version, actorId, timestamp }) => ({
         version,
         actorId,
         timestamp,
      })),
   };
}

export async function GET(request: NextRequest) {
   const gate = await requirePermission(request, SETTINGS_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;

   const row = await prisma.storeSetting.findUnique({ where: { id: "default" } });
   const stored = parseChatAutomations(
      (row?.customConfig as Record<string, unknown> | null)?.[CHAT_AUTOMATIONS_KEY],
   );
   const configuredIds = Object.keys(stored.groups);
   const valid = configuredIds.length
      ? await loadGroupConversations(configuredIds)
      : [];
   const groups = pruneToGroups(stored.groups, new Set(valid.map((c) => c.id)));
   const allGroups = await loadGroupConversations();
   return NextResponse.json({
      ...publicConfig(stored, groups),
      availableGroups: allGroups.map((c) => ({
         id: c.id,
         name: c.name || "Unnamed group",
         memberCount: Array.isArray(c.members) ? c.members.length : 0,
      })),
   });
}

export async function PUT(request: NextRequest) {
   const gate = await requirePermission(request, SETTINGS_UPDATE_CANDIDATES);
   if (gate instanceof NextResponse) return gate;

   let body: unknown;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
   }
   const input = (body ?? {}) as Record<string, unknown>;
   const baseVersion = input.baseVersion;
   if (typeof baseVersion !== "number" || !Number.isInteger(baseVersion) || baseVersion < 0) {
      return NextResponse.json(
         { error: "A non-negative integer baseVersion is required." },
         { status: 400 },
      );
   }

   const isRestore = input.restoreVersion !== undefined;
   let submittedGroups: ChatAutomationsGroups | null = null;
   if (!isRestore) {
      const verdict = validateChatAutomationsGroups(input.groups ?? {});
      if (!verdict.ok) {
         return NextResponse.json({ error: verdict.message }, { status: 400 });
      }
      submittedGroups = verdict.groups;
      // Submitted groups must name real group conversations.
      const ids = Object.keys(submittedGroups);
      if (ids.length) {
         const found = await loadGroupConversations(ids);
         const foundIds = new Set(found.map((c) => c.id));
         const unknown = ids.filter((id) => !foundIds.has(id));
         if (unknown.length) {
            return NextResponse.json(
               { error: `Unknown or non-group conversation: ${unknown[0]}` },
               { status: 400 },
            );
         }
      }
   } else if (
      typeof input.restoreVersion !== "number" ||
      !Number.isInteger(input.restoreVersion) ||
      (input.restoreVersion as number) < 0
   ) {
      return NextResponse.json(
         { error: "restoreVersion must be a non-negative integer." },
         { status: 400 },
      );
   }

   const auditCtx = requestAuditContext(request);
   try {
      const outcome = await prisma.$transaction(async (tx) => {
         // Serialize writers on the singleton row. When the
         // row does not exist yet, create it (all columns
         // carry schema defaults); a racing create surfaces
         // as P2002 and is treated as a conflict below.
         const locked = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM StoreSetting WHERE id = 'default' FOR UPDATE
         `;
         let before = await tx.storeSetting.findUnique({
            where: { id: "default" },
         });
         if (!before) {
            if (locked.length === 0) {
               before = await tx.storeSetting.create({ data: { id: "default" } });
            } else {
               before = await tx.storeSetting.findUnique({
                  where: { id: "default" },
               });
            }
         }
         const storedConfig = (before?.customConfig ?? null) as
            | Record<string, unknown>
            | null;
         const stored = parseChatAutomations(storedConfig?.[CHAT_AUTOMATIONS_KEY]);
         if (stored.version !== baseVersion) {
            return { conflict: true as const, current: stored };
         }

         let nextGroups: ChatAutomationsGroups;
         if (isRestore) {
            const snapshot = stored.history.find(
               (h) => h.version === input.restoreVersion,
            );
            if (!snapshot) {
               return { missingSnapshot: true as const, current: stored };
            }
            // The snapshot was validated when written; it is
            // re-validated by parseChatAutomations on every
            // read. Entries for conversations deleted since
            // are pruned, never resurrected as access.
            const existing = await tx.conversation.findMany({
               where: { type: "group" },
               select: { id: true },
            });
            nextGroups = pruneToGroups(
               snapshot.snapshot,
               new Set(existing.map((c) => c.id)),
            );
         } else {
            nextGroups = submittedGroups!;
         }

         const built = buildNextChatAutomations(
            stored,
            nextGroups,
            gate.session.id,
            new Date().toISOString(),
         );
         if (!built.ok) {
            return { invalid: built.message, current: stored };
         }
         const customConfig = {
            ...(storedConfig ?? {}),
            [CHAT_AUTOMATIONS_KEY]: built.config,
         };
         const updated = await tx.storeSetting.update({
            where: { id: "default" },
            data: { customConfig: customConfig as unknown as Prisma.InputJsonValue },
         });
         await logAudit(tx, {
            actor: auditActorFromContext(gate),
            action: "UPDATE",
            entityType: "SETTING",
            entityId: updated.id,
            summary: isRestore
               ? `Chat automations configuration restored from version ${input.restoreVersion} (now version ${built.config.version})`
               : `Chat automations configuration updated (version ${built.config.version})`,
            changes: {
               chatAutomationsVersion: {
                  from: stored.version,
                  to: built.config.version,
               },
            },
            ...auditCtx,
         });
         return { conflict: false as const, config: built.config };
      });

      if ("conflict" in outcome && outcome.conflict) {
         const current = outcome.current;
         const ids = Object.keys(current.groups);
         const valid = ids.length ? await loadGroupConversations(ids) : [];
         const groups = pruneToGroups(current.groups, new Set(valid.map((c) => c.id)));
         return NextResponse.json(
            {
               error:
                  "This configuration was changed by someone else. The latest version is shown — review it and save again.",
               config: publicConfig(current, groups),
            },
            { status: 409 },
         );
      }
      if ("missingSnapshot" in outcome) {
         return NextResponse.json(
            { error: `No history snapshot exists for version ${input.restoreVersion}.` },
            { status: 400 },
         );
      }
      if ("invalid" in outcome) {
         return NextResponse.json({ error: outcome.invalid }, { status: 400 });
      }
      const config = outcome.config!;
      const ids = Object.keys(config.groups);
      const valid = ids.length ? await loadGroupConversations(ids) : [];
      const groups = pruneToGroups(config.groups, new Set(valid.map((c) => c.id)));
      return NextResponse.json(publicConfig(config, groups));
   } catch (error) {
      // A racing first-create loses the unique key — that is
      // a version conflict, not a server error.
      if (
         typeof error === "object" &&
         error !== null &&
         (error as { code?: string }).code === "P2002"
      ) {
         return NextResponse.json(
            { error: "Configuration was just created by another request. Reload and try again." },
            { status: 409 },
         );
      }
      return NextResponse.json(
         { error: "Failed to save chat automations configuration." },
         { status: 500 },
      );
   }
}
