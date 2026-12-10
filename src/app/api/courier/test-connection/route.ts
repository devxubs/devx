import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@src/lib/auth";
import { auditActorFromContext, requestAuditContext } from "@src/lib/audit";
import { prisma } from "@src/lib/prisma";
import { COURIER_PROVIDER_IDS, type CourierProviderId, type PathaoConfig } from "@src/lib/courier/config";
import {
   maybeReencryptStored,
   resolveProviderConfig,
} from "@src/lib/courier/credentials";
import { getPathaoAccessToken, resetPathaoTokenCache } from "@src/lib/courier/pathao";
import { verifySteadfastCredentials } from "@src/lib/courier/steadfast";
import type {
   EcourierConfig,
   RedxConfig,
   SteadfastConfig,
   TaratariConfig,
} from "@src/lib/courier/config";
import { verifyRedxCredentials } from "@src/lib/courier/redx";
import { verifyEcourierCredentials } from "@src/lib/courier/ecourier";
import { verifyTaratariCredentials } from "@src/lib/courier/taratari";
import { CourierApiError } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";

// Courier connection test (Phase 2) — ADMINISTRATOR ONLY.
//
// The workflow is Save → Test: this endpoint accepts ONLY a
// provider identifier and always tests the SAVED / effective
// credentials, resolved server-side through the same resolver
// the booking path will use. Unsaved form values can never be
// tested — any credential field in the body is a 400.
//
// Pathao: the token cache is reset BEFORE the test, then the
// existing OAuth issue-token request runs over the secure
// outbound transport. The issued token is never persisted to
// the database, never returned, and never logged; provider
// error bodies are never forwarded — only the HTTP status and
// a generic message reach the client.
//
// Steadfast: GET /get_balance — documented non-mutating
// authenticated endpoint; creates nothing.
// REDX: GET /areas — documented non-mutating authenticated
// endpoint; creates nothing.
// eCourier: POST /packages — documented non-mutating
// authenticated endpoint; also verifies the configured
// package_code is assigned. Creates nothing.
// Taratari Express: GET /get-balance — documented
// non-mutating authenticated endpoint; creates nothing.
// (Create-only provider: no status endpoint exists to test.)

async function handlePost(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const limited = courierRateLimit(
      request,
      "test-connection",
      auditActorFromContext(gate).id,
      10,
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
   const keys = Object.keys(body as Record<string, unknown>);
   if (keys.some((key) => key !== "provider")) {
      return NextResponse.json(
         {
            error:
               "Test Connection accepts only a provider identifier. Save the credentials first — only saved credentials can be tested.",
         },
         { status: 400 },
      );
   }
   const provider = (body as { provider?: unknown }).provider;
   if (
      typeof provider !== "string" ||
      !COURIER_PROVIDER_IDS.includes(provider as CourierProviderId)
   ) {
      return NextResponse.json(
         { error: "Unknown courier provider." },
         { status: 400 },
      );
   }

   if (provider === "steadfast") {
      // Safe non-mutating check: GET /get_balance.
      const resolvedSf = await resolveProviderConfig("steadfast", prisma);
      if (!resolvedSf.config) {
         return NextResponse.json({
            provider,
            verified: false,
            code: "NOT_CONFIGURED",
            message:
               "No complete credential set is saved or configured for Steadfast.",
         });
      }
      try {
         await verifySteadfastCredentials(
            resolvedSf.config as SteadfastConfig,
         );
         return NextResponse.json({
            provider,
            verified: true,
            source: resolvedSf.source,
            message:
               "Steadfast accepted the saved credentials (balance check).",
         });
      } catch (error) {
         return NextResponse.json({
            provider,
            verified: false,
            source: resolvedSf.source,
            message:
               error instanceof CourierApiError && error.status
                  ? `Steadfast rejected the saved credentials (HTTP ${error.status}).`
                  : "Steadfast verification could not be completed.",
         });
      }
   }

   if (provider === "redx") {
      const resolvedRx = await resolveProviderConfig("redx", prisma);
      if (!resolvedRx.config) {
         return NextResponse.json({
            provider,
            verified: false,
            code: "NOT_CONFIGURED",
            message:
               "No complete credential set is saved or configured for REDX.",
         });
      }
      try {
         await verifyRedxCredentials(resolvedRx.config as RedxConfig);
         return NextResponse.json({
            provider,
            verified: true,
            source: resolvedRx.source,
            message: "REDX accepted the saved credentials (area lookup).",
         });
      } catch (error) {
         return NextResponse.json({
            provider,
            verified: false,
            source: resolvedRx.source,
            message:
               error instanceof CourierApiError && error.status
                  ? `REDX rejected the saved credentials (HTTP ${error.status}).`
                  : "REDX verification could not be completed.",
         });
      }
   }

   if (provider === "ecourier") {
      const resolvedEc = await resolveProviderConfig("ecourier", prisma);
      if (!resolvedEc.config) {
         return NextResponse.json({
            provider,
            verified: false,
            code: "NOT_CONFIGURED",
            message:
               "No complete credential set is saved or configured for eCourier.",
         });
      }
      try {
         await verifyEcourierCredentials(resolvedEc.config as EcourierConfig);
         return NextResponse.json({
            provider,
            verified: true,
            source: resolvedEc.source,
            message:
               "eCourier accepted the saved credentials (assigned packages).",
         });
      } catch (error) {
         return NextResponse.json({
            provider,
            verified: false,
            source: resolvedEc.source,
            message:
               error instanceof CourierApiError && error.status
                  ? `eCourier rejected the saved credentials (HTTP ${error.status}).`
                  : "eCourier verification could not be completed.",
         });
      }
   }

   if (provider === "taratari") {
      const resolvedTt = await resolveProviderConfig("taratari", prisma);
      if (!resolvedTt.config) {
         return NextResponse.json({
            provider,
            verified: false,
            code: "NOT_CONFIGURED",
            message:
               "No complete credential set is saved or configured for Taratari Express.",
         });
      }
      try {
         await verifyTaratariCredentials(
            resolvedTt.config as TaratariConfig,
         );
         return NextResponse.json({
            provider,
            verified: true,
            source: resolvedTt.source,
            message:
               "Taratari Express accepted the saved credentials (balance check).",
         });
      } catch (error) {
         return NextResponse.json({
            provider,
            verified: false,
            source: resolvedTt.source,
            message:
               error instanceof CourierApiError && error.status
                  ? `Taratari Express rejected the saved credentials (HTTP ${error.status}).`
                  : "Taratari Express verification could not be completed.",
         });
      }
   }

   // Pathao. Lazy rotation first (a successful decrypt under the
   // previous key re-encrypts under the current key), then the
   // token cache is reset so a token cached under previous
   // credentials can never produce a false pass.
   await maybeReencryptStored(
      prisma,
      "pathao",
      auditActorFromContext(gate),
      requestAuditContext(request),
   );
   resetPathaoTokenCache();

   const resolved = await resolveProviderConfig("pathao", prisma);
   if (!resolved.config) {
      if (resolved.storedHealth === "not-stored") {
         return NextResponse.json({
            provider,
            verified: false,
            code: "NOT_CONFIGURED",
            message:
               "No complete credential set is saved or configured for Pathao.",
         });
      }
      return NextResponse.json({
         provider,
         verified: false,
         code: "CREDENTIALS_UNAVAILABLE",
         message:
            "Stored Pathao credentials cannot be used and no complete environment configuration exists.",
      });
   }

   try {
      await getPathaoAccessToken(resolved.config as PathaoConfig);
      return NextResponse.json({
         provider,
         verified: true,
         source: resolved.source,
         message:
            "Pathao accepted the saved credentials — an access token was issued.",
      });
   } catch (error) {
      // Only the HTTP status / failure kind is reported. The
      // error's own message is deliberately NOT forwarded: it can
      // embed provider response text.
      if (error instanceof CourierApiError && error.status) {
         return NextResponse.json({
            provider,
            verified: false,
            source: resolved.source,
            message: `Pathao rejected the saved credentials (HTTP ${error.status}).`,
         });
      }
      if (error instanceof CourierApiError && error.kind === "timeout") {
         return NextResponse.json({
            provider,
            verified: false,
            source: resolved.source,
            message: "Pathao did not answer in time (request timed out).",
         });
      }
      return NextResponse.json({
         provider,
         verified: false,
         source: resolved.source,
         message: "Pathao could not be reached from the server (network error).",
      });
   }
}

export async function POST(request: NextRequest) {
   const response = await handlePost(request);
   // Persist last test result on the provider row (best-effort).
   try {
      const data = await response.clone().json().catch(() => null);
      if (data?.provider && typeof data.verified === "boolean") {
         await prisma.courierProvider.updateMany({
            where: { adapterId: data.provider },
            data: {
               lastTestAt: new Date(),
               lastTestOk: data.verified,
               lastTestMessage: typeof data.message === "string" ? data.message.slice(0, 300) : null,
            },
         });
      }
   } catch { /* provider table may not exist yet */ }
   return response;
}
