import { describe, it, expect } from "vitest";
import {
   SETTINGS_SEARCH_INDEX,
   searchSettings,
} from "../src/Pages/admin/Settings/Layout/settingsSearchIndex";

describe("settings search index", () => {
   it("only points at tabs that exist", () => {
      const tabs = new Set([
         "general", "pos", "products", "customers", "expenses",
         "invoices", "permissions", "prefixes", "appearance",
         "courier", "system", "chat", "security", "profile",
      ]);
      for (const entry of SETTINGS_SEARCH_INDEX) {
         expect(tabs.has(entry.tab)).toBe(true);
         expect(entry.label.length).toBeGreaterThan(0);
      }
   });

   it("has no duplicate label+tab pairs", () => {
      const seen = new Set<string>();
      for (const entry of SETTINGS_SEARCH_INDEX) {
         const key = `${entry.tab}:${entry.label}`;
         expect(seen.has(key)).toBe(false);
         seen.add(key);
      }
   });
});

describe("searchSettings", () => {
   it("returns nothing for an empty query", () => {
      expect(searchSettings("")).toEqual([]);
      expect(searchSettings("   ")).toEqual([]);
   });

   it("matches labels case-insensitively", () => {
      const results = searchSettings("currency symbol");
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].label).toBe("Currency Symbol");
      expect(results[0].tab).toBe("general");
   });

   it("ranks label matches above hint matches", () => {
      const results = searchSettings("sound");
      expect(results[0].label.toLowerCase()).toContain("sound");
   });

   it("matches hints (descriptions)", () => {
      const results = searchSettings("low stock alert level");
      expect(results.some((r) => r.label === "Default Low Stock Threshold")).toBe(true);
   });

   it("matches the tab label", () => {
      const results = searchSettings("courier");
      expect(results.length).toBeGreaterThan(0);
      expect(results.every((r) => r.tab === "courier" || r.label.toLowerCase().includes("courier"))).toBe(true);
   });

   it("caps the result count", () => {
      expect(searchSettings("default").length).toBeLessThanOrEqual(8);
   });

   it("returns an empty list when nothing matches", () => {
      expect(searchSettings("zzz-no-such-setting")).toEqual([]);
   });
});
