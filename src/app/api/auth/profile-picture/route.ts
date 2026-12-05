import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import {
   logAuditStandalone,
   auditActorFromContext,
   requestAuditContext,
} from "@src/lib/audit";

/**
 * POST /api/auth/profile-picture — change the AUTHENTICATED
 * user's own profile picture (User.image).
 *
 * Self-scoped by construction: the target is always the session
 * user from the server-side auth context. Any user id in the
 * request body is ignored — there is no way to name another
 * account. The image value must be empty (removes the picture)
 * or a path produced by the uploads route ("/uploads/<file>"),
 * whose own gate (?purpose=profile-picture) requires an active
 * session and whose validation (raster types, magic bytes, size
 * cap, generated filenames) is unchanged.
 */
const UPLOAD_PATH = /^\/uploads\/[A-Za-z0-9._-]+$/;

export async function POST(request: NextRequest) {
   const gate = await requireActiveSession(request);
   if (gate instanceof NextResponse) return gate;

   let body: any;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json(
         { error: "Validation error", message: "Request body must be valid JSON." },
         { status: 400 },
      );
   }

   const image = body?.image;
   if (
      typeof image !== "string" ||
      image.length > 500 ||
      (image !== "" && !UPLOAD_PATH.test(image))
   ) {
      return NextResponse.json(
         {
            error: "Validation error",
            message: "image must be an uploaded file path or an empty string.",
         },
         { status: 400 },
      );
   }

   const updated = await prisma.user.update({
      where: { id: gate.userId },
      data: { image: image === "" ? null : image },
      select: { id: true, image: true },
   });

   await logAuditStandalone({
      actor: auditActorFromContext(gate),
      action: "UPDATE",
      entityType: "USER",
      entityId: gate.userId,
      summary: image === "" ? "Profile picture removed" : "Profile picture updated",
      ...requestAuditContext(request),
   });

   return NextResponse.json({ success: true, image: updated.image });
}
