import { describe, expect, it } from "vitest";

import {
   LIMITED_CONFIG_KEYS,
   LIMITED_SETTING_COLUMNS,
   findRestrictedLimitedKeys,
   mergeLimitedConfig,
   pickLimitedSettings,
} from "../src/lib/limitedSettings";

describe("limited settings whitelist", () => {
   it("contains only the approved POS operational subset", () => {
      expect([...LIMITED_SETTING_COLUMNS]).toEqual(["enableStockValidation"]);
      expect([...LIMITED_CONFIG_KEYS].sort()).toEqual(
         [
            "orderCreateDefaultProductId",
            "orderCreateDefaultSource",
            "orderCreateDefaultStatus",
            "orderListDefaultStatuses",
            "orderStatusHidden",
            "orderStatusOrder",
            "orderTableColumns",
         ].sort(),
      );
   });

   it("excludes notification settings — they are view-only in limited mode", () => {
      expect(LIMITED_SETTING_COLUMNS).not.toContain("enableLowStockAlert");
      expect(LIMITED_CONFIG_KEYS).not.toContain("notificationPrefs");
   });

   it("excludes financial, format and payment configuration", () => {
      for (const restricted of [
         "defaultTaxRate",
         "defaultDiscountRate",
         "defaultDeliveryCharge",
         "invoicePrefix",
         "defaultPaymentMethod",
      ]) {
         expect(LIMITED_SETTING_COLUMNS).not.toContain(restricted);
      }
      expect(LIMITED_CONFIG_KEYS).not.toContain("paymentMethods");
   });
});

describe("findRestrictedLimitedKeys", () => {
   it("accepts a pure limited body", () => {
      expect(
         findRestrictedLimitedKeys({
            enableStockValidation: true,
            customConfig: {
               orderStatusOrder: ["PENDING"],
               orderCreateDefaultStatus: "PENDING",
            },
         }),
      ).toEqual([]);
   });

   it("flags restricted columns, including view-only notification settings", () => {
      expect(findRestrictedLimitedKeys({ defaultTaxRate: 5 })).toEqual([
         "defaultTaxRate",
      ]);
      expect(findRestrictedLimitedKeys({ enableLowStockAlert: true })).toEqual([
         "enableLowStockAlert",
      ]);
   });

   it("flags restricted config keys with a dotted name", () => {
      expect(
         findRestrictedLimitedKeys({ customConfig: { paymentMethods: [] } }),
      ).toEqual(["customConfig.paymentMethods"]);
   });

   it("allows notificationPrefs as the sound-only carrier (2026-12-06)", () => {
      expect(
         findRestrictedLimitedKeys({
            customConfig: { notificationPrefs: { globals: {} } },
         }),
      ).toEqual([]);
      // …but a restricted key riding alongside it is still flagged.
      expect(
         findRestrictedLimitedKeys({
            customConfig: {
               notificationPrefs: { globals: {} },
               paymentMethods: [],
            },
         }),
      ).toEqual(["customConfig.paymentMethods"]);
   });

   it("flags a non-object body and a non-object customConfig", () => {
      expect(findRestrictedLimitedKeys(null)).toEqual(["<body>"]);
      expect(findRestrictedLimitedKeys([1, 2])).toEqual(["<body>"]);
      expect(findRestrictedLimitedKeys({ customConfig: "x" })).toEqual([
         "customConfig",
      ]);
   });
});

describe("pickLimitedSettings", () => {
   it("picks only whitelisted keys that are present", () => {
      const { data, config } = pickLimitedSettings({
         enableStockValidation: false,
         customConfig: { orderStatusHidden: ["CANCELLED"], orderTableColumns: [] },
      });
      expect(data).toEqual({ enableStockValidation: false });
      expect(config).toEqual({
         orderStatusHidden: ["CANCELLED"],
         orderTableColumns: [],
      });
   });

   it("returns empty picks for a non-object body", () => {
      expect(pickLimitedSettings(undefined)).toEqual({ data: {}, config: {} });
   });

   it("passes the notificationPrefs sound carrier through untouched", () => {
      const carrier = { globals: { messageSoundId: "ding" } };
      const { config } = pickLimitedSettings({
         customConfig: { notificationPrefs: carrier },
      });
      expect(config).toEqual({ notificationPrefs: carrier });
   });
});

describe("mergeLimitedConfig", () => {
   it("overlays the subset and preserves restricted keys (incl. notificationPrefs)", () => {
      const current = {
         notificationPrefs: { globals: { enabled: true } },
         paymentMethods: [{ name: "Cash" }],
         orderStatusOrder: ["PENDING"],
      };
      const merged = mergeLimitedConfig(current, {
         orderStatusOrder: ["CONFIRMED", "PENDING"],
      });
      expect(merged.orderStatusOrder).toEqual(["CONFIRMED", "PENDING"]);
      expect(merged.notificationPrefs).toEqual({ globals: { enabled: true } });
      expect(merged.paymentMethods).toEqual([{ name: "Cash" }]);
   });

   it("treats a missing or invalid current config as empty", () => {
      expect(mergeLimitedConfig(null, { orderStatusHidden: [] })).toEqual({
         orderStatusHidden: [],
      });
   });
});
