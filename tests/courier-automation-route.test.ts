import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const requireAdmin = vi.fn();
const requirePermission = vi.fn();
const loadAutomationConfig = vi.fn();
const runAutoRetries = vi.fn();
const reconcileActiveShipments = vi.fn();
const acquireReconcileLock = vi.fn();
const releaseReconcileLock = vi.fn();
const courierRateLimit = vi.fn();

vi.mock("@src/lib/auth", () => ({
   requireAdmin: (...a: any[]) => requireAdmin(...a),
   requirePermission: (...a: any[]) => requirePermission(...a),
}));
vi.mock("@src/lib/audit", () => ({
   auditActorFromContext: () => ({ id: "u1", label: "Admin" }),
   logAudit: vi.fn(async () => {}),
}));
vi.mock("@src/lib/prisma", () => ({ prisma: {} }));
vi.mock("@src/lib/courier/automation", () => ({
   automationHistory: vi.fn(async () => ({})),
   autoAssignOrder: vi.fn(),
   loadAutomationConfig: (...a: any[]) => loadAutomationConfig(...a),
   providerCandidates: vi.fn(async () => []),
}));
vi.mock("@src/lib/courier/assignment", () => ({
   assignCourierToOrder: vi.fn(),
}));
vi.mock("@src/lib/courier/autoRetry", () => ({
   runAutoRetries: (...a: any[]) => runAutoRetries(...a),
}));
vi.mock("@src/lib/courier/booking", () => ({
   acquireReconcileLock: (...a: any[]) => acquireReconcileLock(...a),
   reconcileActiveShipments: (...a: any[]) => reconcileActiveShipments(...a),
   releaseReconcileLock: (...a: any[]) => releaseReconcileLock(...a),
}));
vi.mock("@src/lib/courier/rateLimit", () => ({
   courierRateLimit: (...a: any[]) => courierRateLimit(...a),
}));

import { POST } from "@src/app/api/courier/automation/route";

const request = (action: string) =>
   new NextRequest("http://localhost/api/courier/automation", {
      method: "POST",
      body: JSON.stringify({ action }),
      headers: { "content-type": "application/json" },
   });

beforeEach(() => {
   vi.clearAllMocks();
   requireAdmin.mockResolvedValue({ session: { id: "u1" } });
   courierRateLimit.mockReturnValue(null);
   loadAutomationConfig.mockResolvedValue({
      autoRetryEnabled: true,
      trackingSyncEnabled: true,
      syncIntervalMinutes: {},
   });
   acquireReconcileLock.mockResolvedValue("owner-1");
   releaseReconcileLock.mockResolvedValue(undefined);
   runAutoRetries.mockResolvedValue({ attempted: 0 });
   reconcileActiveShipments.mockResolvedValue({ checked: 0 });
});

describe("automation execution lock + rate limit", () => {
   it("run-sync acquires and releases the reconcile lock", async () => {
      const res = await POST(request("run-sync"));
      expect(res.status).toBe(200);
      expect(acquireReconcileLock).toHaveBeenCalledTimes(1);
      expect(reconcileActiveShipments).toHaveBeenCalledTimes(1);
      expect(releaseReconcileLock).toHaveBeenCalledWith("owner-1");
      expect(courierRateLimit).toHaveBeenCalledWith(
         expect.anything(), "automation-execute", "u1", 10,
      );
   });
   it("run-auto-retry skips when the lock is held elsewhere", async () => {
      acquireReconcileLock.mockResolvedValue(null);
      const res = await POST(request("run-auto-retry"));
      expect(res.status).toBe(200);
      expect((await res.json()).skipped).toMatch(/already running/);
      expect(runAutoRetries).not.toHaveBeenCalled();
   });
   it("rate limit blocks execution before the lock", async () => {
      courierRateLimit.mockReturnValue(
         NextResponse.json({ error: "slow down" }, { status: 429 }),
      );
      const res = await POST(request("run-sync"));
      expect(res.status).toBe(429);
      expect(acquireReconcileLock).not.toHaveBeenCalled();
   });
   it("disabled automation never takes the lock", async () => {
      loadAutomationConfig.mockResolvedValue({
         autoRetryEnabled: false, trackingSyncEnabled: false,
         syncIntervalMinutes: {},
      });
      const res = await POST(request("run-auto-retry"));
      expect(res.status).toBe(403);
      expect(acquireReconcileLock).not.toHaveBeenCalled();
   });
});
