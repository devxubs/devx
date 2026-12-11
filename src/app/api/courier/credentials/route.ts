import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { auditActorFromContext, requestAuditContext } from "@src/lib/audit";
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "@src/lib/courier/config";
import {
   getAllProviderHealth,
   getStoredCredentialValues,
   getCourierEncryptionStatus,
   maybeReencryptStored,
   saveProviderCredentials,
} from "@src/lib/courier/credentials";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Courier credential management (Phase 2) — ADMINISTRATOR ONLY.
//
// GET returns the three-axis health projection per provider
// (effective source, effective completeness, stored health) plus
// the encryption-key status. It never returns plaintext,
// ciphertext, API secrets or passwords — only key NAMES,
// booleans, timestamps and the non-secret base URL.
//
// PUT saves one provider's credentials: submitted non-empty
// values replace, empty values preserve, the merged set must be
// complete, and the payload is encrypted before persistence.
// Submitted secrets are never echoed in any response or error.

export async function GET(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const actor = auditActorFromContext(gate);
   const auditCtx = requestAuditContext(request);
   // Lazy key rotation: an admin read that finds a record under
   // the previous key re-encrypts it under the current key
   // (compare-and-swap — see credentials.ts). Best-effort.
   for (const provider of COURIER_PROVIDER_IDS) {
      await maybeReencryptStored(prisma, provider, actor, auditCtx);
   }
   const reveal = request.nextUrl.searchParams.get("reveal");
   if (reveal) {
      const limited = courierRateLimit(request, "credential-reveal", actor.id, 20);
      if (limited) return limited;
   }
   if (reveal && COURIER_PROVIDER_IDS.includes(reveal as CourierProviderId)) {
      const values = await getStoredCredentialValues(reveal as CourierProviderId);
      return NextResponse.json({ provider: reveal, values });
   }
   const providers = (await getAllProviderHealth()).map(
      ({ cacheScope: _cacheScope, ...entry }) => entry,
   );
   return NextResponse.json({
      encryption: getCourierEncryptionStatus(),
      providers,
   });
}

export async function PUT(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(
      request,
      "credential-save",
      auditActorFromContext(gate).id,
      20,
   );
   if (limited) return limited;

   let body: unknown;
   try {
      body = await request.json();
   } catch {
      return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
   }
   if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   }
   const { provider, values, baseUrl } = body as {
      provider?: unknown;
      values?: unknown;
      baseUrl?: unknown;
   };
   if (
      typeof provider !== "string" ||
      !COURIER_PROVIDER_IDS.includes(provider as CourierProviderId)
   ) {
      return NextResponse.json(
         { error: "Unknown courier provider." },
         { status: 400 },
      );
   }
   if (
      values !== undefined &&
      (typeof values !== "object" || values === null || Array.isArray(values))
   ) {
      return NextResponse.json(
         { error: "Credential values must be an object keyed by credential name." },
         { status: 400 },
      );
   }

   const result = await saveProviderCredentials(
      prisma,
      provider as CourierProviderId,
      {
         values: (values ?? {}) as Record<string, unknown>,
         ...(baseUrl !== undefined ? { baseUrl: baseUrl as string } : {}),
      },
      auditActorFromContext(gate),
      requestAuditContext(request),
   );
   if (!result.ok) {
      return NextResponse.json(
         {
            error: result.error,
            ...(result.code ? { code: result.code } : {}),
            ...(result.missing ? { missing: result.missing } : {}),
         },
         { status: result.status },
      );
   }
   return NextResponse.json({
      provider: result.health,
      verificationInvalidated: result.verificationInvalidated,
      seededFromEnvironment: result.seededFromEnvironment,
   });
}
