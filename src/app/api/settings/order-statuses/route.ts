import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import {
   isStatusColor,
   planStatusReorder,
   validateNewStatusLabel,
} from "@src/lib/orderStatusRegistry";
import {
   loadEffectiveStatusDefs,
   STATUS_MANAGE_PERMISSIONS,
} from "@src/lib/orderStatusServer";

/**
 * Custom Order Status — management collection endpoints.
 *
 * Every method is gated by the SETTINGS permission (the exact
 * candidate list the Settings PUT gate uses — the approved
 * decision: settings permission controls management, not
 * admin-only). System statuses are protected: they are never
 * created here, and the [id] route refuses to modify or
 * delete them.
 *
 * GET  — the effective registry (DB rows merged over the
 *        built-in system definitions).
 * POST — create a custom status { label, color? }. The key is
 *        generated once from the label and never changes.
 * PUT  — reorder: { keys: [...] } must be an exact permutation
 *        of the registry keys; sortOrder is rewritten in one
 *        transaction (rows are upserted, so a reorder also
 *        materialises any system definition the registration
 *        script has not written yet — with its own data).
 */
export async function GET(request: NextRequest) {
   const gate = await requirePermission(request, [
      ...STATUS_MANAGE_PERMISSIONS,
   ]);
   if (gate instanceof NextResponse) return gate;
   const defs = await loadEffectiveStatusDefs();
   return NextResponse.json({ defs });
}

export async function POST(request: NextRequest) {
   const gate = await requirePermission(request, [
      ...STATUS_MANAGE_PERMISSIONS,
   ]);
   if (gate instanceof NextResponse) return gate;

   try {
      const body = await request.json().catch(() => ({}));
      const defs = await loadEffectiveStatusDefs();
      const verdict = validateNewStatusLabel(body?.label, defs);
      if (!verdict.ok) {
         return NextResponse.json(
            { error: "Validation error", message: verdict.message },
            { status: 400 },
         );
      }
      const color = body?.color ?? null;
      if (color !== null && !isStatusColor(color)) {
         return NextResponse.json(
            {
               error: "Validation error",
               message: "color must be one of the fixed palette colors.",
            },
            { status: 400 },
         );
      }
      const sortOrder =
         defs.reduce((max, d) => Math.max(max, d.sortOrder), -1) + 1;
      try {
         const created = await prisma.orderStatusDef.create({
            data: {
               key: verdict.key,
               label: verdict.label,
               sortOrder,
               isSystem: false,
               isActive: true,
               color,
            },
         });
         return NextResponse.json({ def: created }, { status: 201 });
      } catch (err: any) {
         // Unique-key race: a concurrent create took the key.
         if (err?.code === "P2002") {
            return NextResponse.json(
               {
                  error: "Duplicate status",
                  message: `A status with the key ${verdict.key} already exists.`,
               },
               { status: 409 },
            );
         }
         throw err;
      }
   } catch {
      return NextResponse.json(
         { error: "Failed to create status" },
         { status: 500 },
      );
   }
}

export async function PUT(request: NextRequest) {
   const gate = await requirePermission(request, [
      ...STATUS_MANAGE_PERMISSIONS,
   ]);
   if (gate instanceof NextResponse) return gate;

   try {
      const body = await request.json().catch(() => ({}));
      const defs = await loadEffectiveStatusDefs();
      const planned = planStatusReorder(defs, body?.keys);
      if (!planned) {
         return NextResponse.json(
            {
               error: "Validation error",
               message:
                  "keys must list every registered status exactly once.",
            },
            { status: 400 },
         );
      }
      await prisma.$transaction(
         planned.map((def) =>
            prisma.orderStatusDef.upsert({
               where: { key: def.key },
               create: {
                  key: def.key,
                  label: def.label,
                  sortOrder: def.sortOrder,
                  isSystem: def.isSystem,
                  isActive: def.isActive,
                  color: def.color,
               },
               update: { sortOrder: def.sortOrder },
            }),
         ),
      );
      return NextResponse.json({ defs: planned });
   } catch {
      return NextResponse.json(
         { error: "Failed to reorder statuses" },
         { status: 500 },
      );
   }
}
