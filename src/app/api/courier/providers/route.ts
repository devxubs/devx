import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { auditActorFromContext, requestAuditContext } from "@src/lib/audit";
import { logProviderActivity } from "@src/lib/courier/activityAudit";
import { findDuplicateProvider, listProviders, serializeProvider, validateProviderInput } from "@src/lib/courier/providers";
import { verifiedApiAdapterIds } from "@src/lib/courier/verificationState";

export async function GET(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   try {
      const [providers, verifiedIds] = await Promise.all([
         listProviders(),
         verifiedApiAdapterIds(prisma, process.env, true),
      ]);
      // Derived boolean only — fingerprints never leave the server.
      return NextResponse.json({
         providers: providers.map((provider: any) => ({
            ...provider,
            verificationCurrent:
               provider.adapterId != null && verifiedIds.has(provider.adapterId),
         })),
      });
   } catch {
      return NextResponse.json({ error: "Courier provider table is not available yet. Run prisma db push." }, { status: 503 });
   }
}

export async function POST(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object") return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   const validated = validateProviderInput(body);
   if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
   const actor = auditActorFromContext(gate);
   try {
      // Provider row + activity audit commit together.
      const duplicate = await findDuplicateProvider(prisma, validated.data);
      if (duplicate) return NextResponse.json({ error: duplicate, code: "COURIER_PROVIDER_DUPLICATE" }, { status: 409 });
      const created = await prisma.$transaction(async (tx: any) => {
         const row = await tx.courierProvider.create({
            data: { ...validated.data, createdById: actor.id, createdByLabel: actor.label } as any,
         });
         await logProviderActivity(
            tx, actor, row, "provider_created",
            Object.keys(validated.data), requestAuditContext(request),
         );
         return row;
      });
      return NextResponse.json({ provider: serializeProvider(created) }, { status: 201 });
   } catch (err: any) {
      if (err?.code === "P2002") return NextResponse.json({ error: "A courier with this name already exists." }, { status: 409 });
      return NextResponse.json({ error: "Could not create courier provider." }, { status: 500 });
   }
}
