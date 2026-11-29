import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import {
   isOrderStatusFkError,
   isStatusColor,
   resolveStatusDef,
   validateStatusRename,
} from "@src/lib/orderStatusRegistry";
import {
   loadEffectiveStatusDefs,
   STATUS_MANAGE_PERMISSIONS,
} from "@src/lib/orderStatusServer";

/**
 * Custom Order Status — single-status management endpoints.
 * The route parameter is the status KEY (immutable).
 *
 * PATCH  — rename (label), recolor (fixed palette), and/or
 *          activate/deactivate a CUSTOM status. System
 *          statuses are protected: any PATCH on a system key
 *          is refused (labels/colors locked, always active).
 * DELETE — delete a CUSTOM status that no order uses. The
 *          usage count is checked inside a transaction and
 *          the Order_status_fkey FK (Push 3) is the authority:
 *          if an order assignment races the check, the
 *          database rejects the delete and this handler
 *          answers 409 with a FRESH count. On success the key
 *          is also scrubbed from the Settings display config
 *          (status order / visibility / list default) in the
 *          same transaction, so no dangling config remains.
 */

async function gate(request: NextRequest) {
   return requirePermission(request, [...STATUS_MANAGE_PERMISSIONS]);
}

function keyOf(params: { id: string }): string {
   return decodeURIComponent(params.id || "").trim().toUpperCase();
}

export async function PATCH(
   request: NextRequest,
   { params }: { params: Promise<{ id: string }> },
) {
   const g = await gate(request);
   if (g instanceof NextResponse) return g;

   try {
      const key = keyOf(await params);
      const defs = await loadEffectiveStatusDefs();
      const def = resolveStatusDef(key, defs);
      if (!def) {
         return NextResponse.json(
            { error: "Status not found" },
            { status: 404 },
         );
      }
      if (def.isSystem) {
         return NextResponse.json(
            {
               error: "Protected status",
               message:
                  "System statuses are protected and cannot be renamed, recolored or deactivated.",
            },
            { status: 400 },
         );
      }
      const body = await request.json().catch(() => ({}));
      const data: { label?: string; color?: string | null; isActive?: boolean } =
         {};

      if (body?.label !== undefined) {
         const verdict = validateStatusRename(key, body.label, defs);
         if (!verdict.ok) {
            return NextResponse.json(
               { error: "Validation error", message: verdict.message },
               { status: 400 },
            );
         }
         data.label = verdict.label;
      }
      if (body?.color !== undefined) {
         if (body.color !== null && !isStatusColor(body.color)) {
            return NextResponse.json(
               {
                  error: "Validation error",
                  message: "color must be one of the fixed palette colors.",
               },
               { status: 400 },
            );
         }
         data.color = body.color;
      }
      if (body?.isActive !== undefined) {
         if (typeof body.isActive !== "boolean") {
            return NextResponse.json(
               {
                  error: "Validation error",
                  message: "isActive must be a boolean.",
               },
               { status: 400 },
            );
         }
         data.isActive = body.isActive;
      }
      if (Object.keys(data).length === 0) {
         return NextResponse.json(
            {
               error: "Validation error",
               message: "Nothing to update: provide label, color or isActive.",
            },
            { status: 400 },
         );
      }
      const updated = await prisma.orderStatusDef.update({
         where: { key },
         data,
      });
      return NextResponse.json({ def: updated });
   } catch {
      return NextResponse.json(
         { error: "Failed to update status" },
         { status: 500 },
      );
   }
}

export async function DELETE(
   request: NextRequest,
   { params }: { params: Promise<{ id: string }> },
) {
   const g = await gate(request);
   if (g instanceof NextResponse) return g;

   const key = keyOf(await params);
   const defs = await loadEffectiveStatusDefs();
   const def = resolveStatusDef(key, defs);
   if (!def) {
      return NextResponse.json({ error: "Status not found" }, { status: 404 });
   }
   if (def.isSystem) {
      return NextResponse.json(
         {
            error: "Protected status",
            message: "System statuses are protected and cannot be deleted.",
         },
         { status: 400 },
      );
   }

   const countOrders = () =>
      prisma.order.count({ where: { status: key } });

   try {
      const outcome = await prisma.$transaction(async (tx) => {
         // Friendly pre-check (UX layer): refuse with the
         // exact count before attempting the delete. The FK
         // remains the authority (below).
         const used = await tx.order.count({ where: { status: key } });
         if (used > 0) return { deleted: false, used } as const;

         await tx.orderStatusDef.delete({ where: { key } });

         // Scrub the key from the display config in the same
         // transaction so no dangling references remain.
         const setting = await tx.storeSetting.findUnique({
            where: { id: "default" },
            select: { customConfig: true },
         });
         const cfg =
            setting?.customConfig &&
            typeof setting.customConfig === "object" &&
            !Array.isArray(setting.customConfig)
               ? { ...(setting.customConfig as Record<string, any>) }
               : null;
         if (cfg) {
            let touched = false;
            if (Array.isArray(cfg.orderStatusOrder)) {
               cfg.orderStatusOrder = cfg.orderStatusOrder.filter(
                  (k: any) => k !== key,
               );
               touched = true;
            }
            if (cfg.orderStatusHidden && typeof cfg.orderStatusHidden === "object") {
               for (const loc of ["create", "filter"] as const) {
                  if (Array.isArray(cfg.orderStatusHidden[loc])) {
                     cfg.orderStatusHidden[loc] =
                        cfg.orderStatusHidden[loc].filter((k: any) => k !== key);
                     touched = true;
                  }
               }
            }
            if (Array.isArray(cfg.orderListDefaultStatuses)) {
               cfg.orderListDefaultStatuses =
                  cfg.orderListDefaultStatuses.filter((k: any) => k !== key);
               touched = true;
            }
            if (touched) {
               await tx.storeSetting.update({
                  where: { id: "default" },
                  data: { customConfig: cfg },
               });
            }
         }
         return { deleted: true, used: 0 } as const;
      });

      if (!outcome.deleted) {
         return NextResponse.json(
            {
               error: "Status in use",
               message: `This status is used by ${outcome.used} order${outcome.used === 1 ? "" : "s"} and cannot be deleted.`,
               count: outcome.used,
            },
            { status: 409 },
         );
      }
      return NextResponse.json({ ok: true, key });
   } catch (err) {
      // FK race (authority layer): an order was assigned this
      // status between the count and the delete — the database
      // rejected the delete. Answer 409 with a FRESH count.
      if (isOrderStatusFkError(err)) {
         const used = await countOrders().catch(() => 0);
         return NextResponse.json(
            {
               error: "Status in use",
               message: `This status is used by ${used} order${used === 1 ? "" : "s"} and cannot be deleted.`,
               count: used,
            },
            { status: 409 },
         );
      }
      return NextResponse.json(
         { error: "Failed to delete status" },
         { status: 500 },
      );
   }
}
