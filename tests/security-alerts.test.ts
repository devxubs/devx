import { describe, it, expect } from "vitest";
import {
   SECURITY_ALERT_DEFAULTS,
   resolveSecurityAlertConfig,
} from "../src/lib/securityAlerts";

/**
 * Phase C4: the failed-sign-in alert configuration. The resolver
 * is the only reader of customConfig.securityAlerts (the login
 * route's producer and the Security settings tab both go through
 * it), so its fallbacks and clamps are the contract: a bad blob
 * can neither disable the alert nor make it spam.
 */
describe("resolveSecurityAlertConfig (Phase C4)", () => {
   it("returns the defaults when nothing is stored", () => {
      expect(resolveSecurityAlertConfig(null)).toEqual(SECURITY_ALERT_DEFAULTS);
      expect(resolveSecurityAlertConfig(undefined)).toEqual(SECURITY_ALERT_DEFAULTS);
      expect(resolveSecurityAlertConfig({})).toEqual(SECURITY_ALERT_DEFAULTS);
      expect(resolveSecurityAlertConfig({ securityAlerts: null })).toEqual(
         SECURITY_ALERT_DEFAULTS,
      );
   });

   it("keeps valid stored values", () => {
      expect(
         resolveSecurityAlertConfig({
            securityAlerts: { failedLoginThreshold: 3, failedLoginWindowMinutes: 30 },
         }),
      ).toEqual({ failedLoginThreshold: 3, failedLoginWindowMinutes: 30 });
   });

   it("clamps out-of-range values instead of trusting them", () => {
      expect(
         resolveSecurityAlertConfig({
            securityAlerts: { failedLoginThreshold: 1, failedLoginWindowMinutes: 1 },
         }),
      ).toEqual({ failedLoginThreshold: 2, failedLoginWindowMinutes: 5 });
      expect(
         resolveSecurityAlertConfig({
            securityAlerts: { failedLoginThreshold: 500, failedLoginWindowMinutes: 9999 },
         }),
      ).toEqual({ failedLoginThreshold: 50, failedLoginWindowMinutes: 240 });
   });

   it("falls back per-field on mistyped values", () => {
      expect(
         resolveSecurityAlertConfig({
            securityAlerts: { failedLoginThreshold: "many", failedLoginWindowMinutes: 45 },
         }),
      ).toEqual({ failedLoginThreshold: 5, failedLoginWindowMinutes: 45 });
      expect(
         resolveSecurityAlertConfig({ securityAlerts: "nope" }),
      ).toEqual(SECURITY_ALERT_DEFAULTS);
   });
});
