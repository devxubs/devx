import { describe, it, expect, vi } from "vitest";
vi.mock("@src/lib/prisma", () => ({ prisma: {} }));
import {
   validateProviderInput, validateDeliveryConfig, findDuplicateProvider,
   activeManualProviderNames, providerReferenceCount,
} from "@src/lib/courier/providers";

describe("dynamic courier providers", () => {
   it("manual provider needs only a name", () => {
      const r = validateProviderInput({ name: "My Courier", integrationType: "MANUAL" });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.data.adapterId).toBeNull();
   });
   it("API provider requires a supported adapter", () => {
      expect(validateProviderInput({ name: "X", integrationType: "API", adapterId: "paperfly" }).ok).toBe(false) // BLOCKED: no adapter;
      const r = validateProviderInput({ name: "X", integrationType: "API", adapterId: "pathao" });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.data.credentialKey).toBe("pathao");
   });
   it("rejects missing name and bad email", () => {
      expect(validateProviderInput({ integrationType: "MANUAL" }).ok).toBe(false);
      expect(validateProviderInput({ name: "X", integrationType: "MANUAL", supportEmail: "nope" }).ok).toBe(false);
   });
   it("delivery config validates BDT amounts", () => {
      expect(validateDeliveryConfig({ insideDhakaCharge: -5 }).ok).toBe(false);
      expect(validateDeliveryConfig({ codPercentage: 101 }).ok).toBe(false);
      const r = validateDeliveryConfig({ insideDhakaCharge: 60, codSupported: true });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value?.insideDhakaCharge).toBe(60);
   });
   it("duplicate guard blocks name variants and second adapter row", async () => {
      const db = { courierProvider: { findMany: async () => [
         { id: "1", name: "Pathao", adapterId: "pathao", integrationType: "API" },
         { id: "2", name: "Local Rider", adapterId: null, integrationType: "MANUAL" },
      ] } };
      expect(await findDuplicateProvider(db, { name: " pathao ", integrationType: "MANUAL" })).toMatch(/already exists/);
      expect(await findDuplicateProvider(db, { name: "Pathao 2", integrationType: "API", adapterId: "pathao" })).toMatch(/adapter/);
      expect(await findDuplicateProvider(db, { name: "Pathao", integrationType: "API", adapterId: "pathao" }, "1")).toBeNull();
      expect(await findDuplicateProvider(db, { name: "New", integrationType: "MANUAL" })).toBeNull();
   });
   it("active manual names come from the database, blocked hidden", async () => {
      const db = { courierProvider: {
         upsert: vi.fn(async () => ({})),
         findMany: vi.fn(async () => [{ name: "Alpha" }, { name: "Paperfly" }, { name: "Beta" }]),
      } };
      expect(await activeManualProviderNames(db)).toEqual(["Alpha", "Beta"]);
   });
   it("blocked providers cannot be created or renamed into", () => {
      expect(validateProviderInput({ name: "Paperfly", integrationType: "MANUAL" }).ok).toBe(false);
      expect(validateProviderInput({ name: "s a paribahan", integrationType: "MANUAL" }).ok).toBe(false);
      expect(validateProviderInput({ name: "Steadfast", integrationType: "API", adapterId: "steadfast" }).ok).toBe(true);
   });
   it("reference count covers orders and shipments", async () => {
      const db = {
         order: { count: vi.fn(async () => 3) },
         courierShipment: { count: vi.fn(async () => 2) },
      };
      expect(await providerReferenceCount(db, { name: "Steadfast", adapterId: "steadfast" })).toBe(5);
      expect(await providerReferenceCount(db, { name: "Manual X", adapterId: null })).toBe(3);
   });
});
