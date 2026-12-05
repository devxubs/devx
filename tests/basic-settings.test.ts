import { describe, expect, it } from "vitest";

import {
   BASIC_CONFIG_KEYS,
   BASIC_SETTING_COLUMNS,
   findRestrictedBasicKeys,
   mergeBasicConfig,
   pickBasicSettings,
} from "../src/lib/basicSettings";

describe("basic settings whitelist", () => {
   it("contains only the approved business-basic columns", () => {
      expect([...BASIC_SETTING_COLUMNS].sort()).toEqual(
         [
            "address",
            "currency",
            "currencySymbol",
            "email",
            "invoiceFooter",
            "invoiceHeader",
            "logoUrl",
            "phone",
            "storeName",
            "tagline",
         ].sort(),
      );
      // Restricted columns must never be part of the basic set.
      for (const restricted of [
         "defaultTaxRate",
         "defaultDeliveryCharge",
         "defaultPaymentMethod",
         "timezone",
         "language",
         "prefixOrder",
      ]) {
         expect(BASIC_SETTING_COLUMNS).not.toContain(restricted);
      }
   });

   it("contains only invoice/receipt presentation config keys", () => {
      for (const restricted of [
         "paymentMethods",
         "notificationPrefs",
         "securityAlerts",
         "defaultCourierName",
         "defaultWarehouseId",
      ]) {
         expect(BASIC_CONFIG_KEYS).not.toContain(restricted);
      }
      expect(BASIC_CONFIG_KEYS).toContain("invoiceTemplateId");
      expect(BASIC_CONFIG_KEYS).toContain("accentColor");
   });
});

describe("findRestrictedBasicKeys", () => {
   it("accepts a pure basic body", () => {
      expect(
         findRestrictedBasicKeys({
            storeName: "My Shop",
            currency: "BDT",
            customConfig: { accentColor: "#0F766E", showLogoOnReceipt: true },
         }),
      ).toEqual([]);
   });

   it("flags restricted top-level keys", () => {
      expect(
         findRestrictedBasicKeys({ storeName: "X", defaultTaxRate: 5 }),
      ).toEqual(["defaultTaxRate"]);
      expect(findRestrictedBasicKeys({ timezone: "UTC" })).toEqual(["timezone"]);
   });

   it("flags restricted customConfig keys with a dotted name", () => {
      expect(
         findRestrictedBasicKeys({
            customConfig: { accentColor: "#000000", paymentMethods: [] },
         }),
      ).toEqual(["customConfig.paymentMethods"]);
   });

   it("flags a non-object body and a non-object customConfig", () => {
      expect(findRestrictedBasicKeys(null)).toEqual(["<body>"]);
      expect(findRestrictedBasicKeys("nope")).toEqual(["<body>"]);
      expect(findRestrictedBasicKeys({ customConfig: 42 })).toEqual([
         "customConfig",
      ]);
   });
});

describe("pickBasicSettings", () => {
   it("picks only whitelisted keys that are present", () => {
      const { data, config } = pickBasicSettings({
         storeName: "Shop",
         phone: "0123",
         customConfig: { termsText: "Terms", showSkuColumn: false },
      });
      expect(data).toEqual({ storeName: "Shop", phone: "0123" });
      expect(config).toEqual({ termsText: "Terms", showSkuColumn: false });
   });

   it("returns empty picks for a non-object body", () => {
      expect(pickBasicSettings(null)).toEqual({ data: {}, config: {} });
   });
});

describe("mergeBasicConfig", () => {
   it("overlays the subset and preserves every restricted key", () => {
      const current = {
         paymentMethods: [{ name: "Cash" }],
         securityAlerts: { failedLoginThreshold: 3 },
         accentColor: "#111111",
      };
      const merged = mergeBasicConfig(current, { accentColor: "#222222" });
      expect(merged.accentColor).toBe("#222222");
      expect(merged.paymentMethods).toEqual([{ name: "Cash" }]);
      expect(merged.securityAlerts).toEqual({ failedLoginThreshold: 3 });
   });

   it("treats a missing or invalid current config as empty", () => {
      expect(mergeBasicConfig(null, { termsText: "T" })).toEqual({
         termsText: "T",
      });
      expect(mergeBasicConfig("junk", {})).toEqual({});
   });
});
