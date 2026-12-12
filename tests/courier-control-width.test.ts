import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";

const tab = readFileSync("src/Pages/admin/Settings/Tabs/CourierTab.tsx", "utf8");
const providerModal = readFileSync(
   "src/Pages/admin/Settings/Tabs/CourierProviderModal.tsx", "utf8");
const credentialModal = readFileSync(
   "src/Pages/admin/Settings/Tabs/CourierCredentialModal.tsx", "utf8");
const settingsField = readFileSync(
   "src/Pages/admin/Settings/Tabs/SettingsField.tsx", "utf8");
const courierSources = [tab, providerModal, credentialModal];

describe("courier settings consistent control width", () => {
   it("standard width is the shared SettingsField 440px cap", () => {
      expect(settingsField).toContain("export const SETTINGS_FIELD_MAX_WIDTH = 440");
      // SettingsField itself: width 100% under the cap (responsive).
      expect(settingsField).toContain('width: "100%"');
      expect(settingsField).toContain("SETTINGS_FIELD_MAX_WIDTH");
   });

   it("no courier control uses full/wide or a one-off width", () => {
      for (const src of courierSources) {
         expect(src).not.toContain('width="full"');
         expect(src).not.toContain('width="wide"');
         expect(src).not.toContain("sm: 180");
         expect(src).not.toContain("maxWidth: 440");
      }
   });

   it("modal fields use the standard SettingsField width", () => {
      // Add Courier: select + credential fields.
      expect(providerModal.match(/<SettingsField/g)).toHaveLength(2);
      // Configure: credential fields + API base URL.
      expect(credentialModal.match(/<SettingsField/g)).toHaveLength(2);
   });

   it("standalone activity filter controls reuse the standard width", () => {
      expect(tab).toContain(
         'import SettingsField, { SETTINGS_FIELD_MAX_WIDTH } from "./SettingsField"');
      expect(tab).toContain("const courierControlWidthSx = {");
      expect(tab).toContain('width: "100%",');
      expect(tab).toContain("maxWidth: SETTINGS_FIELD_MAX_WIDTH,");
      // Category, provider and date-range controls (graph + table
      // areas share this rendering, so both stay consistent).
      expect(tab.match(/<Box sx=\{courierControlWidthSx\}>/g)).toHaveLength(3);
   });

   it("switch rows and pickup form use the shared constant, switch untouched", () => {
      expect(tab.match(/maxWidth: SETTINGS_FIELD_MAX_WIDTH/g)).toHaveLength(5);
      // No switch sizing props were introduced.
      expect(tab).not.toMatch(/CustomSwitch[^>]*\bsx=/);
   });
});
