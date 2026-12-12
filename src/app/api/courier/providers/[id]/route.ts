import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { findDuplicateProvider, providerReferenceCount, serializeProvider, validateProviderInput } from "@src/lib/courier/providers";
import { auditActorFromContext, requestAuditContext } from "@src/lib/audit";
import {
   logProviderActivity, logProviderDeleteBlocked, providerChangedFields,
} from "@src/lib/courier/activityAudit";
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "@src/lib/courier/config";
import { resolveProviderHealth } from "@src/lib/courier/credentials";

async function find(id: string) {
   return prisma.courierProvider.findUnique({ where: { id } }).catch(() => null);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const provider = await find((await params).id);
   if (!provider) return NextResponse.json({ error: "Courier provider not found." }, { status: 404 });
   return NextResponse.json({ provider: serializeProvider(provider) });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const { id } = await params;
   const existing = await find(id);
   if (!existing) return NextResponse.json({ error: "Courier provider not found." }, { status: 404 });
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object") return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   const validated = validateProviderInput(body, true);
   if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
   const actor = auditActorFromContext(gate);
   const duplicate = await findDuplicateProvider(
      prisma,
      { ...(existing as any), ...validated.data },
      id,
   ).catch(() => null);
   if (duplicate) return NextResponse.json({ error: duplicate, code: "COURIER_PROVIDER_DUPLICATE" }, { status: 409 });
   try {
      // Audit only actual changes: a no-op save (including
      // re-setting the same active state) writes no row.
      const changedFields = providerChangedFields(existing as any, {
         ...(existing as any), ...validated.data,
      });
      const activeChanged =
         validated.data.isActive !== undefined &&
         validated.data.isActive !== existing.isActive;
      const updated = await prisma.$transaction(async (tx: any) => {
         const row = await tx.courierProvider.update({ where: { id }, data: validated.data as any });
         if (changedFields.length > 0 || activeChanged) {
            await logProviderActivity(
               tx, actor, row,
               activeChanged
                  ? row.isActive
                     ? "provider_activated"
                     : "provider_deactivated"
                  : "provider_updated",
               activeChanged ? [...changedFields, "isActive"] : changedFields,
               requestAuditContext(request),
            );
         }
         return row;
      });
      return NextResponse.json({ provider: serializeProvider(updated) });
   } catch (err: any) {
      if (err?.code === "P2002") return NextResponse.json({ error: "A courier with this name already exists." }, { status: 409 });
      return NextResponse.json({ error: "Could not update courier provider." }, { status: 500 });
   }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const { id } = await params;
   const existing = await find(id);
   if (!existing) return NextResponse.json({ error: "Courier provider not found." }, { status: 404 });
   try {
      // Only genuinely unconfigured providers may be deleted.
      // A configured API provider (stored or environment
      // credentials effective) is blocked server-side too, not
      // just hidden in the UI; credentials/history stay intact.
      if (
         existing.integrationType === "API" &&
         existing.adapterId &&
         (COURIER_PROVIDER_IDS as string[]).includes(existing.adapterId)
      ) {
         const health = await resolveProviderHealth(
            existing.adapterId as CourierProviderId,
         );
         if (health.effectiveConfigured) {
            return NextResponse.json(
               { error: "This courier is configured and cannot be deleted. Deactivate it instead.", code: "COURIER_PROVIDER_CONFIGURED" },
               { status: 409 },
            );
         }
      }
      const refs = await providerReferenceCount(prisma, existing);
      if (refs > 0) {
         await logProviderDeleteBlocked(
            auditActorFromContext(gate), existing as any, refs,
            requestAuditContext(request),
         );
         return NextResponse.json(
            { error: `This courier is referenced by ${refs} order/shipment record(s) and cannot be deleted. Deactivate it instead.` },
            { status: 409 },
         );
      }
      await prisma.$transaction(async (tx: any) => {
         await tx.courierProvider.delete({ where: { id } });
         await logProviderActivity(
            tx, auditActorFromContext(gate), existing as any,
            "provider_deleted", [], requestAuditContext(request),
         );
      });
      return NextResponse.json({ ok: true });
   } catch (err: any) {
      // Surface a clear error instead of an opaque 500 (e.g. the
      // CourierProvider table missing in the connected database).
      const missingTable = String(err?.message ?? "").includes("does not exist");
      return NextResponse.json(
         { error: missingTable
            ? "Courier provider table is missing in the connected database. Run prisma db push against the app database."
            : "Could not delete courier provider." },
         { status: missingTable ? 503 : 500 },
      );
   }
}
