import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const requireAdmin = vi.fn();
const getStoredCredentialValues = vi.fn(async () => ({ STEADFAST_API_KEY: "api-1" }));
const saveProviderCredentials = vi.fn(async () => ({ ok: true, health: {} }));

vi.mock("@src/lib/auth", () => ({ requireAdmin: (...a: any[]) => requireAdmin(...a) }));
vi.mock("@src/lib/prisma", () => ({ prisma: {} }));
vi.mock("@src/lib/audit", () => ({
   auditActorFromContext: () => ({ id: "a", label: "A" }),
   requestAuditContext: () => undefined,
}));
vi.mock("@src/lib/courier/credentials", () => ({
   getAllProviderHealth: vi.fn(async () => []),
   getCourierEncryptionStatus: vi.fn(() => ({ keyConfigured: true, keyValid: true })),
   getStoredCredentialValues: (...a: any[]) => getStoredCredentialValues(...(a as [])),
   maybeReencryptStored: vi.fn(async () => {}),
   saveProviderCredentials: (...a: any[]) => saveProviderCredentials(...(a as [])),
}));

import { GET, PUT } from "@src/app/api/courier/credentials/route";

const denied = () => NextResponse.json({ error: "denied" }, { status: 403 });
beforeEach(() => vi.clearAllMocks());

describe("credentials route authorization", () => {
   it("unauthorized GET reveal is denied, values never read", async () => {
      requireAdmin.mockResolvedValue(denied());
      const res = await GET(new NextRequest("http://localhost/api/courier/credentials?reveal=steadfast"));
      expect(res.status).toBe(403);
      expect(getStoredCredentialValues).not.toHaveBeenCalled();
      expect(JSON.stringify(await res.json())).not.toContain("api-1");
   });
   it("unauthorized PUT is denied, nothing saved", async () => {
      requireAdmin.mockResolvedValue(denied());
      const res = await PUT(new NextRequest("http://localhost/api/courier/credentials", {
         method: "PUT", body: JSON.stringify({ provider: "steadfast", values: {} }),
         headers: { "Content-Type": "application/json" },
      }));
      expect(res.status).toBe(403);
      expect(saveProviderCredentials).not.toHaveBeenCalled();
   });
});
