import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { providerReferenceCount, serializeProvider, validateProviderInput } from "@src/lib/courier/providers";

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
   try {
      const updated = await prisma.courierProvider.update({ where: { id }, data: validated.data as any });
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
      const refs = await providerReferenceCount(prisma, existing);
      if (refs > 0) {
         return NextResponse.json(
            { error: `This courier is referenced by ${refs} order/shipment record(s) and cannot be deleted. Deactivate it instead.` },
            { status: 409 },
         );
      }
      await prisma.courierProvider.delete({ where: { id } });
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
