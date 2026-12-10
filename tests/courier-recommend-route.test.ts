import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const requirePermission = vi.fn();
const loadAutomationConfig = vi.fn();
const recommendForOrder = vi.fn();

vi.mock("@src/lib/auth", () => ({
   requirePermission: (...args: any[]) => requirePermission(...args),
}));
vi.mock("@src/lib/audit", () => ({
   auditActorFromContext: () => ({ id: "u1", label: "Admin" }),
}));
vi.mock("@src/lib/courier/automation", () => ({
   loadAutomationConfig: (...args: any[]) => loadAutomationConfig(...args),
   recommendForOrder: (...args: any[]) => recommendForOrder(...args),
}));
vi.mock("@src/lib/courier/rateLimit", () => ({
   courierRateLimit: () => null,
}));

import { POST } from "@src/app/api/courier/recommend/route";

const request = () =>
   new NextRequest("http://localhost/api/courier/recommend", {
      method: "POST",
      body: JSON.stringify({ weightKg: 1 }),
      headers: { "content-type": "application/json" },
   });

beforeEach(() => {
   vi.clearAllMocks();
   requirePermission.mockResolvedValue({ session: { id: "u1" } });
   recommendForOrder.mockResolvedValue({ enabled: true, recommendations: [] });
});

describe("POST /api/courier/recommend gating", () => {
   it("403 when recommendationEnabled is off, never computes", async () => {
      loadAutomationConfig.mockResolvedValue({ recommendationEnabled: false });
      const res = await POST(request());
      expect(res.status).toBe(403);
      expect(recommendForOrder).not.toHaveBeenCalled();
   });
   it("computes when enabled", async () => {
      loadAutomationConfig.mockResolvedValue({ recommendationEnabled: true });
      const res = await POST(request());
      expect(res.status).toBe(200);
      expect(recommendForOrder).toHaveBeenCalledTimes(1);
   });
   it("permission denial passes through", async () => {
      requirePermission.mockResolvedValue(
         NextResponse.json({ error: "denied" }, { status: 403 }),
      );
      const res = await POST(request());
      expect(res.status).toBe(403);
      expect(loadAutomationConfig).not.toHaveBeenCalled();
   });
});
