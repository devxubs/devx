import { describe, expect, it } from "vitest";
import {
   AUTOMATION_IDS,
   AUTOMATION_REGISTRY,
   getAutomationDefinition,
} from "../src/lib/automations/registry";
import {
   EMPTY_CHAT_AUTOMATIONS,
   MAX_AUTOMATION_GROUPS,
   buildNextChatAutomations,
   parseChatAutomations,
   validateChatAutomationsGroups,
} from "../src/lib/chatAutomations";

describe("automation registry", () => {
   it("defines exactly the seven module automations", () => {
      expect(AUTOMATION_REGISTRY.map((d) => d.id)).toEqual([
         "customer.create",
         "supplier.create",
         "expense.create",
         "asset.create",
         "product.create",
         "purchase.create",
         "order.create",
      ]);
   });

   it("has unique IDs and unique field keys per definition", () => {
      expect(AUTOMATION_IDS.size).toBe(AUTOMATION_REGISTRY.length);
      for (const def of AUTOMATION_REGISTRY) {
         const keys = def.fields.map((f) => f.key);
         expect(new Set(keys).size).toBe(keys.length);
         expect(def.createPermissions.length).toBeGreaterThan(0);
         expect(def.createRoute.startsWith("/api/")).toBe(true);
      }
   });

   it("marks route-required fields truthfully", () => {
      const required = (id: string) =>
         getAutomationDefinition(id)!.fields.filter((f) => f.required).map((f) => f.key);
      expect(required("customer.create")).toEqual(["name"]);
      expect(required("supplier.create")).toEqual(["name"]);
      expect(required("expense.create")).toEqual(["type", "amount"]);
      expect(required("asset.create")).toEqual(["name"]);
      expect(required("product.create")).toEqual(["productName", "regularPrice"]);
      // The purchase route accepts an empty items array today —
      // documented via automationRequired, NOT route-required.
      expect(required("purchase.create")).toEqual([]);
      expect(required("order.create")).toEqual(["products"]);
   });

   it("never marks a server-generated field as required or defaultable", () => {
      for (const def of AUTOMATION_REGISTRY) {
         for (const f of def.fields) {
            if (f.kind === "server-generated") {
               expect(f.required).toBe(false);
               expect(f.supportsDefault).toBe(false);
            }
         }
      }
   });

   it("returns undefined for unknown IDs", () => {
      expect(getAutomationDefinition("order.delete")).toBeUndefined();
      expect(AUTOMATION_IDS.has("order.delete")).toBe(false);
   });
});

const validGroups = {
   group1: {
      automations: {
         "expense.create": {
            enabled: true,
            defaults: { type: "Office Supplies" },
            postSummary: true,
            summaryTemplate: "Expense recorded.",
         },
         "order.create": { enabled: false },
      },
   },
};

describe("validateChatAutomationsGroups", () => {
   it("accepts a valid configuration", () => {
      const verdict = validateChatAutomationsGroups(validGroups);
      expect(verdict.ok).toBe(true);
      if (verdict.ok) {
         expect(verdict.groups.group1.automations["expense.create"].enabled).toBe(true);
         expect(verdict.groups.group1.automations["expense.create"].defaults).toEqual({
            type: "Office Supplies",
         });
      }
   });

   it("accepts an empty configuration", () => {
      expect(validateChatAutomationsGroups({}).ok).toBe(true);
   });

   it("rejects non-object structures", () => {
      expect(validateChatAutomationsGroups(null).ok).toBe(false);
      expect(validateChatAutomationsGroups([]).ok).toBe(false);
      expect(validateChatAutomationsGroups({ g: "x" }).ok).toBe(false);
      expect(validateChatAutomationsGroups({ g: { automations: [] } }).ok).toBe(false);
   });

   it("rejects unknown automation IDs", () => {
      const verdict = validateChatAutomationsGroups({
         g: { automations: { "order.delete": { enabled: true } } },
      });
      expect(verdict.ok).toBe(false);
      if (!verdict.ok) expect(verdict.message).toContain("Unknown automation ID");
   });

   it("rejects unsupported entry properties and field keys", () => {
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "expense.create": { enabled: true, script: "x" } } },
         }).ok,
      ).toBe(false);
      expect(
         validateChatAutomationsGroups({
            g: {
               automations: {
                  "expense.create": { enabled: true, fields: { paymentMethod: { required: true } } },
               },
            },
         }).ok,
      ).toBe(false);
   });

   it("rejects defaults for fields that do not support them", () => {
      // expense.amount is money the user must enter per expense.
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "expense.create": { enabled: true, defaults: { amount: 100 } } } },
         }).ok,
      ).toBe(false);
      // Wrong value type for a supported default.
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "expense.create": { enabled: true, defaults: { type: 42 } } } },
         }).ok,
      ).toBe(false);
      // Select default outside the allowed options.
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "product.create": { enabled: true, defaults: { taxMode: "ZERO" } } } },
         }).ok,
      ).toBe(false);
   });

   it("enforces the group count limit", () => {
      const groups: Record<string, unknown> = {};
      for (let i = 0; i <= MAX_AUTOMATION_GROUPS; i++) groups[`g${i}`] = { automations: {} };
      expect(validateChatAutomationsGroups(groups).ok).toBe(false);
      delete groups[`g${MAX_AUTOMATION_GROUPS}`];
      expect(validateChatAutomationsGroups(groups).ok).toBe(true);
   });

   it("enforces the summary template length limit", () => {
      const tooLong = "x".repeat(1001);
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "order.create": { enabled: true, postSummary: true, summaryTemplate: tooLong } } },
         }).ok,
      ).toBe(false);
      const exact = "x".repeat(1000);
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "order.create": { enabled: true, postSummary: true, summaryTemplate: exact } } },
         }).ok,
      ).toBe(true);
   });

   it("enforces the serialized size limit", () => {
      const groups: Record<string, unknown> = {};
      for (let i = 0; i < 200; i++) {
         groups[`group-${i}`] = {
            automations: {
               "order.create": {
                  enabled: true,
                  postSummary: true,
                  summaryTemplate: "y".repeat(1000),
               },
            },
         };
      }
      expect(validateChatAutomationsGroups(groups).ok).toBe(false);
   });

   it("rejects prototype-pollution keys as group IDs", () => {
      const payload = JSON.parse('{"__proto__": {"automations": {}}}');
      expect(validateChatAutomationsGroups(payload).ok).toBe(false);
   });

   it("accepts valid field overrides and rejects malformed ones", () => {
      const ok = validateChatAutomationsGroups({
         g: {
            automations: {
               "expense.create": {
                  enabled: true,
                  fields: { note: { hidden: true }, type: { required: true } },
               },
            },
         },
      });
      expect(ok.ok).toBe(true);
      if (ok.ok) {
         expect(ok.groups.g.automations["expense.create"].fields).toEqual({
            note: { hidden: true },
            type: { required: true },
         });
      }
      // Unknown override property.
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "expense.create": { enabled: true, fields: { note: { locked: true } } } } },
         }).ok,
      ).toBe(false);
      // Non-boolean flag value.
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "expense.create": { enabled: true, fields: { note: { hidden: "yes" } } } } },
         }).ok,
      ).toBe(false);
      // Unknown field keys are rejected.
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "expense.create": { enabled: true, fields: { bogus: { hidden: true } } } } },
         }).ok,
      ).toBe(false);
   });

   it("rejects wrong primitive types", () => {
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "order.create": { enabled: "yes" } } },
         }).ok,
      ).toBe(false);
      expect(
         validateChatAutomationsGroups({
            g: { automations: { "order.create": { enabled: true, postSummary: 1 } } },
         }).ok,
      ).toBe(false);
   });
});

describe("parseChatAutomations / buildNextChatAutomations", () => {
   it("parses garbage stored data to the empty configuration", () => {
      expect(parseChatAutomations(null)).toEqual(EMPTY_CHAT_AUTOMATIONS);
      expect(parseChatAutomations("junk")).toEqual(EMPTY_CHAT_AUTOMATIONS);
      expect(parseChatAutomations({ version: -3, groups: { g: { automations: { nope: {} } } } }))
         .toEqual(EMPTY_CHAT_AUTOMATIONS);
   });

   it("increments the version and appends history", () => {
      const first = buildNextChatAutomations(EMPTY_CHAT_AUTOMATIONS, validGroups, "user1", "2026-12-06T00:00:00.000Z");
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.config.version).toBe(1);
      expect(first.config.history).toHaveLength(1);
      expect(first.config.history[0]).toMatchObject({ version: 1, actorId: "user1" });
      const second = buildNextChatAutomations(first.config, {}, "user2", "2026-12-06T01:00:00.000Z");
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.config.version).toBe(2);
      expect(second.config.groups).toEqual({});
      expect(second.config.history).toHaveLength(2);
   });

   it("retains only the latest five history snapshots", () => {
      let config = EMPTY_CHAT_AUTOMATIONS;
      for (let i = 0; i < 8; i++) {
         const built = buildNextChatAutomations(config, {}, "u", new Date().toISOString());
         expect(built.ok).toBe(true);
         if (built.ok) config = built.config;
      }
      expect(config.version).toBe(8);
      expect(config.history).toHaveLength(5);
      expect(config.history.map((h) => h.version)).toEqual([4, 5, 6, 7, 8]);
   });

   it("round-trips through parse", () => {
      const built = buildNextChatAutomations(EMPTY_CHAT_AUTOMATIONS, validGroups, "user1", "2026-12-06T00:00:00.000Z");
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      const parsed = parseChatAutomations(JSON.parse(JSON.stringify(built.config)));
      expect(parsed).toEqual(built.config);
   });
});
