import { describe, expect, it } from "vitest";
import {
   COURIER_REGISTRY_NAMES,
   isApiRegistryName,
   resolveCourierModuleEnabled,
   resolveDefaultCodChargePercent,
   resolveDefaultParcelWeightKg,
   resolveDefaultSendItemDescription,
   validateCourierGeneralConfigInConfig,
} from "@src/lib/courierSubmission";
import { applyInvoicePrefix, validateDeliveryConfig } from "@src/lib/courier/providers";

describe("courier phase 3 registry", () => {
   it("lists 18 owner-approved providers, only Steadfast/Pathao API", () => {
      expect(COURIER_REGISTRY_NAMES).toHaveLength(18);
      expect(COURIER_REGISTRY_NAMES).toContain("REDX");
      expect(isApiRegistryName("Steadfast")).toBe(true);
      expect(isApiRegistryName("Pathao")).toBe(true);
      expect(isApiRegistryName("REDX")).toBe(false);
   });
});

describe("general courier config", () => {
   it("module defaults enabled, explicit false disables", () => {
      expect(resolveCourierModuleEnabled(null)).toBe(true);
      expect(resolveCourierModuleEnabled({})).toBe(true);
      expect(resolveCourierModuleEnabled({ courierModuleEnabled: false })).toBe(false);
   });
   it("resolves bounded weight and COD percent", () => {
      expect(resolveDefaultParcelWeightKg({ defaultParcelWeightKg: 2 })).toBe(2);
      expect(resolveDefaultParcelWeightKg({ defaultParcelWeightKg: 99 })).toBeNull();
      expect(resolveDefaultCodChargePercent({ defaultCodChargePercent: 1.5 })).toBe(1.5);
      expect(resolveDefaultCodChargePercent({ defaultCodChargePercent: 101 })).toBeNull();
   });
   it("validates general keys", () => {
      expect(validateCourierGeneralConfigInConfig({ courierModuleEnabled: "yes" }).ok).toBe(false);
      expect(validateCourierGeneralConfigInConfig({ defaultParcelWeightKg: 0.1 }).ok).toBe(false);
      expect(validateCourierGeneralConfigInConfig({ defaultCodChargePercent: 2, defaultCourierNote: "hi" }).ok).toBe(true);
      expect(resolveDefaultSendItemDescription({ defaultSendItemDescription: true })).toBe(true);
      expect(resolveDefaultSendItemDescription({})).toBe(false);
      expect(validateCourierGeneralConfigInConfig({ defaultSendItemDescription: "yes" }).ok).toBe(false);
      expect(validateCourierGeneralConfigInConfig({ defaultSendItemDescription: true }).ok).toBe(true);
   });
});

describe("provider booking defaults", () => {
   it("validates invoice prefix tokens and weight", () => {
      expect(validateDeliveryConfig({ invoicePrefix: "INV-{order_date}-" }).ok).toBe(true);
      expect(validateDeliveryConfig({ invoicePrefix: "{unknown}" }).ok).toBe(false);
      expect(validateDeliveryConfig({ invoicePrefix: "bad prefix!" }).ok).toBe(false);
      expect(validateDeliveryConfig({ defaultWeightKg: 20 }).ok).toBe(false);
      const r = validateDeliveryConfig({ defaultWeightKg: 1.5, sendItemDescription: true, defaultNote: " Fragile " });
      expect(r.ok && r.value?.defaultNote).toBe("Fragile");
   });
   it("prefix prepends and preserves uniqueness", () => {
      const d = new Date(2026, 11, 10);
      expect(applyInvoicePrefix("INV-{order_date}-", "ORD_12", "ORD_12", d)).toBe("INV-20261210-ORD_12");
      expect(applyInvoicePrefix("{id_mask}-", "ORD_12-R2", "ORD_12", d)).toBe("12-ORD_12-R2");
      expect(applyInvoicePrefix(null, "ORD_12", "ORD_12")).toBe("ORD_12");
      expect(applyInvoicePrefix("X".repeat(30), "ORD_" + "1".repeat(90), "ORD_1")).toBe("ORD_" + "1".repeat(90));
   });
});
