import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, requirePermission } from "@src/lib/auth";
import { auditActorFromContext, logAudit } from "@src/lib/audit";
import { prisma } from "@src/lib/prisma";
import {
   COURIER_AUTOMATION_KEY, resolveAutomationConfig, validateAutomationConfig,
} from "@src/lib/courier/automationConfig";
import { automationHistory, autoAssignOrder, loadAutomationConfig, providerCandidates } from "@src/lib/courier/automation";
import { assignCourierToOrder } from "@src/lib/courier/assignment";
import { runAutoRetries } from "@src/lib/courier/autoRetry";
import {
   acquireReconcileLock, reconcileActiveShipments, releaseReconcileLock,
} from "@src/lib/courier/booking";
import { randomUUID } from "crypto";
import { COURIER_CAPABILITY_DECLARATIONS } from "@src/lib/courier/capabilities";
import { COURIER_PROVIDER_IDS, type CourierProviderId } from "@src/lib/courier/config";
import { courierErrorToHttp } from "@src/lib/courier/errors";
import { courierRateLimit } from "@src/lib/courier/rateLimit";
import { courierSwitchChanges } from "@src/lib/courier/activityLog";

// Automation Control Center API (Phase 6). Config writes and
// automation execution are admin-only; assignment actions use
// order_update. All switches default OFF.
export async function GET(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const [config, candidates, history] = await Promise.all([
      loadAutomationConfig(), providerCandidates(), automationHistory(),
   ]);
   return NextResponse.json({
      config,
      providers: candidates.map((c) => ({
         ...c, capabilities: COURIER_CAPABILITY_DECLARATIONS[c.provider],
      })),
      history,
      cronConfigured: Boolean(process.env.CRON_SECRET?.trim()),
   });
}

export async function PUT(request: NextRequest) {
   const gate = await requireAdmin(request);
   if (gate instanceof NextResponse) return gate;
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object" || Array.isArray(body))
      return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   const err = validateAutomationConfig(body.config);
   if (err) return NextResponse.json({ error: err }, { status: 400 });
   const config = resolveAutomationConfig({ [COURIER_AUTOMATION_KEY]: body.config });
   const actor = auditActorFromContext(gate);
   await prisma.$transaction(async (tx: any) => {
      const settings = await tx.storeSetting.findUnique({ where: { id: "default" } });
      const cfg = settings?.customConfig && typeof settings.customConfig === "object"
         ? { ...settings.customConfig } : {};
      cfg[COURIER_AUTOMATION_KEY] = config;
      await tx.storeSetting.upsert({
         where: { id: "default" },
         update: { customConfig: cfg },
         create: { id: "default", customConfig: cfg },
      });
      // Audit only actual changes: re-saving the identical
      // automation config writes no activity row. Switch
      // changes are recorded explicitly (booleans only).
      const beforeConfig = resolveAutomationConfig(settings?.customConfig);
      if (JSON.stringify(beforeConfig) !== JSON.stringify(config)) {
         const changedSwitches = courierSwitchChanges(
            { courierAutomation: beforeConfig },
            { courierAutomation: config },
         );
         await logAudit(tx, {
            actor, action: "UPDATE", entityType: "SETTING", entityId: "courier-automation",
            summary: "Courier automation settings updated",
            changes: {
               operation: "automation_settings",
               recommendationEnabled: config.recommendationEnabled,
               assignmentEnabled: config.assignmentEnabled,
               autoRetryEnabled: config.autoRetryEnabled,
               trackingSyncEnabled: config.trackingSyncEnabled,
               ...(Object.keys(changedSwitches).length
                  ? { changedSwitches }
                  : {}),
            },
         });
      }
   });
   return NextResponse.json({ config });
}

export async function POST(request: NextRequest) {
   const body = await request.json().catch(() => null);
   if (!body || typeof body !== "object" || Array.isArray(body))
      return NextResponse.json({ error: "Request body must be an object." }, { status: 400 });
   const action = body.action;
   try {
      if (action === "assign" || action === "override") {
         const gate = await requirePermission(request, ["orders", "order", "order_update"]);
         if (gate instanceof NextResponse) return gate;
         const limited = courierRateLimit(request, "automation-assign", auditActorFromContext(gate).id, 30);
         if (limited) return limited;
         if (typeof body.orderId !== "string" || !body.orderId)
            return NextResponse.json({ error: "orderId is required." }, { status: 400 });
         const actor = auditActorFromContext(gate);
         if (action === "assign") {
            const result = await autoAssignOrder(body.orderId, {
               destination: typeof body.destination === "string" ? body.destination : undefined,
               weightKg: typeof body.weightKg === "number" ? body.weightKg : null,
               codAmount: typeof body.codAmount === "number" ? body.codAmount : null,
            }, actor);
            return NextResponse.json(result);
         }
         const provider = body.provider as CourierProviderId;
         if (!COURIER_PROVIDER_IDS.includes(provider))
            return NextResponse.json({ error: "Valid provider is required." }, { status: 400 });
         const config = await loadAutomationConfig();
         const candidates = await providerCandidates();
         const result = await assignCourierToOrder({
            orderId: body.orderId, provider,
            reason: typeof body.reason === "string" && body.reason.trim()
               ? body.reason.trim().slice(0, 300) : "Staff override from courier automation.",
            actor, override: true, config,
            eligible: candidates.filter((c) => c.configured && c.active).map((c) => c.provider),
         });
         return NextResponse.json(result);
      }
      if (action === "run-auto-retry" || action === "run-sync") {
         const gate = await requireAdmin(request);
         if (gate instanceof NextResponse) return gate;
         const limited = courierRateLimit(
            request, "automation-execute", auditActorFromContext(gate).id, 10,
         );
         if (limited) return limited;
         const config = await loadAutomationConfig();
         if (action === "run-auto-retry" && !config.autoRetryEnabled)
            return NextResponse.json({ error: "Auto-retry is disabled." }, { status: 403 });
         if (action === "run-sync" && !config.trackingSyncEnabled)
            return NextResponse.json({ error: "Tracking synchronization is disabled." }, { status: 403 });
         // Same DB reconcile lock as the cron route: manual
         // automation execution must never overlap a scheduled
         // reconcile/auto-retry batch (or another manual run).
         const lockOwner = await acquireReconcileLock(undefined, randomUUID());
         if (!lockOwner) {
            return NextResponse.json(
               { ok: true, skipped: "already running (another instance)" },
               { status: 200 },
            );
         }
         try {
            if (action === "run-auto-retry") {
               return NextResponse.json(
                  await runAutoRetries(config, auditActorFromContext(gate)),
               );
            }
            return NextResponse.json(await reconcileActiveShipments({
               syncIntervalMinutes: config.syncIntervalMinutes,
            }));
         } finally {
            await releaseReconcileLock(lockOwner).catch(() => {});
         }
      }
      return NextResponse.json({ error: "Unknown action." }, { status: 400 });
   } catch (err) {
      const { status, body: errorBody } = courierErrorToHttp(err);
      const code = (err as { code?: string })?.code;
      return NextResponse.json(errorBody, {
         status: code?.includes("DISABLED") ? 403 : code?.includes("CONFLICT") || code?.includes("ALREADY") ? 409 : status,
      });
   }
}
