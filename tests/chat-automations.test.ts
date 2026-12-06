import { describe, expect, it } from "vitest";
import {
   AUTOMATION_IDS,
   AUTOMATION_REGISTRY,
   getAutomationDefinition,
   isMandatoryField,
} from "../src/lib/automations/registry";
import {
   EMPTY_CHAT_AUTOMATIONS,
   MAX_AUTOMATION_GROUPS,
   buildNextChatAutomations,
   parseChatAutomations,
   validateChatAutomationsGroups,
} from "../src/lib/chatAutomations";
import {
   DEFAULT_TEMPLATES,
   automationCommandName,
   automationTemplatePrefix,
   getDefaultTemplate,
} from "../src/lib/automations/templates";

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

describe("default code templates", () => {
   it("exist for all seven automations with the correct command prefix", () => {
      expect(Object.keys(DEFAULT_TEMPLATES).sort()).toEqual(
         [...AUTOMATION_IDS].sort(),
      );
      for (const def of AUTOMATION_REGISTRY) {
         const tpl = getDefaultTemplate(def.id)!;
         expect(tpl.startsWith(automationTemplatePrefix(def.id))).toBe(true);
         expect(tpl.trimEnd().endsWith("}")).toBe(true);
         expect(automationCommandName(def.id)).toBe(def.id.split(".")[0]);
      }
   });

   it("order uses the flat customer shape, never a nested customer object", () => {
      const tpl = getDefaultTemplate("order.create")!;
      expect(tpl).toContain('customer: "CUSTOMER_ID"');
      expect(tpl).toContain('name: "Rahim"');
      expect(tpl).toContain('phone: "017XXXXXXXX"');
      expect(tpl).toContain('address: "Dhaka"');
      expect(tpl).toContain('"PRODUCT_ID_1"');
      expect(tpl).toContain('status: "PENDING"');
      expect(tpl).not.toMatch(/customer\s*:\s*\{/);
   });

   it("generated templates use registry-supported input fields only", () => {
      for (const def of AUTOMATION_REGISTRY) {
         if (def.id === "order.create") continue; // brief-specified flat shape
         const tpl = getDefaultTemplate(def.id)!;
         const inputKeys = new Set(
            def.fields.filter((f) => f.kind === "input").map((f) => f.key),
         );
         const lineKeys = [...tpl.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9.]*):/gm)].map(
            (m) => m[1],
         );
         expect(lineKeys.length).toBeGreaterThan(0);
         for (const key of lineKeys) {
            expect(inputKeys.has(key)).toBe(true);
         }
      }
   });

   it("exclude server-generated and auto-generated fields", () => {
      for (const def of AUTOMATION_REGISTRY) {
         const tpl = getDefaultTemplate(def.id)!;
         expect(tpl).not.toContain("customId");
      }
      const product = getDefaultTemplate("product.create")!;
      expect(product).not.toContain("productSku");
      expect(product).not.toContain("barcode");
      expect(product).not.toContain("productCode");
   });

   it("each automation has a distinct default (reset affects only its own)", () => {
      const values = Object.values(DEFAULT_TEMPLATES);
      expect(new Set(values).size).toBe(7);
   });
});

describe("codeTemplate validation", () => {
   const withTemplate = (id: string, codeTemplate: unknown) => ({
      g: { automations: { [id]: { enabled: true, codeTemplate } } },
   });

   it("accepts each automation's own default template", () => {
      for (const def of AUTOMATION_REGISTRY) {
         expect(
            validateChatAutomationsGroups(
               withTemplate(def.id, getDefaultTemplate(def.id)),
            ).ok,
         ).toBe(true);
      }
   });

   it("rejects a template with another automation's prefix", () => {
      expect(
         validateChatAutomationsGroups(
            withTemplate("expense.create", getDefaultTemplate("order.create")),
         ).ok,
      ).toBe(false);
   });

   it("rejects malformed templates", () => {
      expect(validateChatAutomationsGroups(withTemplate("order.create", "order{ }")).ok).toBe(false);
      expect(validateChatAutomationsGroups(withTemplate("order.create", "@order{")).ok).toBe(false);
      expect(validateChatAutomationsGroups(withTemplate("order.create", "@order{} extra")).ok).toBe(false);
      expect(validateChatAutomationsGroups(withTemplate("order.create", 42)).ok).toBe(false);
   });

   it("enforces the 10,000 character limit", () => {
      const base = getDefaultTemplate("expense.create")!;
      const padded = base.replace("}", `${"// note\n".repeat(1400)}}`);
      expect(padded.length).toBeGreaterThan(10000);
      expect(validateChatAutomationsGroups(withTemplate("expense.create", padded)).ok).toBe(false);
   });

   it("keeps legacy configuration (no codeTemplate) readable", () => {
      const verdict = validateChatAutomationsGroups(validGroups);
      expect(verdict.ok).toBe(true);
      const parsed = parseChatAutomations({
         version: 3,
         groups: validGroups,
         history: [],
      });
      expect(parsed.version).toBe(3);
      expect(
         parsed.groups.group1.automations["expense.create"].defaults,
      ).toEqual({ type: "Office Supplies" });
   });
});

describe("fields + codeTemplate round-trip", () => {
   it("preserves required overrides and codeTemplate through parse and snapshot", () => {
      const groups = {
         g1: {
            automations: {
               "expense.create": {
                  enabled: true,
                  codeTemplate: getDefaultTemplate("expense.create"),
                  fields: { note: { required: true, hidden: true } },
               },
            },
         },
      };
      const verdict = validateChatAutomationsGroups(groups);
      expect(verdict.ok).toBe(true);
      const parsed = parseChatAutomations({ version: 1, groups, history: [] });
      const entry = parsed.groups.g1.automations["expense.create"];
      expect(entry.fields?.note).toEqual({ required: true, hidden: true });
      expect(entry.codeTemplate).toContain("@expense{");
      const built = buildNextChatAutomations(parsed, parsed.groups, "actor-1", "2026-12-06T00:00:00.000Z");
      expect(built.ok).toBe(true);
      if (!built.ok) throw new Error("build failed");
      const snapshot = built.config.history[built.config.history.length - 1].snapshot;
      expect(snapshot.g1.automations["expense.create"].fields?.note).toEqual({
         required: true,
         hidden: true,
      });
      expect(snapshot.g1.automations["expense.create"].codeTemplate).toContain("@expense{");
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

describe("mandatory fields", () => {
   // The exact mandatory set, from the routes' own
   // validation (see registry notes): route-required fields,
   // plus purchase items (automationRequired — the route
   // accepts an empty array, a documented gap).
   const mandatoryCases: Array<[string, string]> = [
      ["customer.create", "name"],
      ["supplier.create", "name"],
      ["expense.create", "type"],
      ["expense.create", "amount"],
      ["asset.create", "name"],
      ["product.create", "productName"],
      ["product.create", "regularPrice"],
      ["purchase.create", "items"],
      ["order.create", "products"],
   ];

   it("classifies exactly the mandatory fields across all seven automations", () => {
      for (const def of AUTOMATION_REGISTRY) {
         for (const f of def.fields) {
            const expected = mandatoryCases.some(([id, key]) => id === def.id && key === f.key);
            expect(isMandatoryField(def, f.key), `${def.id}.${f.key}`).toBe(expected);
         }
      }
   });

   it.each(mandatoryCases)("rejects making %s.%s optional in a client write", (id, key) => {
      const groups = {
         g1: { automations: { [id]: { enabled: true, fields: { [key]: { required: false } } } } },
      };
      const verdict = validateChatAutomationsGroups(groups);
      expect(verdict.ok).toBe(false);
      if (!verdict.ok) expect(verdict.message).toContain("always required");
   });

   it("accepts mandatory fields stored as required and configurable fields either way", () => {
      const groups = {
         g1: {
            automations: {
               "product.create": {
                  enabled: true,
                  fields: { productName: { required: true }, brand: { required: false } },
               },
               "customer.create": {
                  enabled: true,
                  fields: { phone: { required: true }, email: { required: false } },
               },
            },
         },
      };
      expect(validateChatAutomationsGroups(groups).ok).toBe(true);
   });

   it("coerces legacy stored mandatory-off overrides on read instead of dropping the config", () => {
      const stored = {
         version: 3,
         groups: {
            g1: {
               automations: {
                  "expense.create": {
                     enabled: true,
                     codeTemplate: getDefaultTemplate("expense.create"),
                     fields: { note: { required: true, hidden: true }, amount: { required: false } },
                  },
               },
            },
         },
         history: [],
      };
      const parsed = parseChatAutomations(stored);
      const entry = parsed.groups.g1.automations["expense.create"];
      expect(entry.enabled).toBe(true);
      expect(entry.fields?.amount).toEqual({ required: true });
      expect(entry.fields?.note).toEqual({ required: true, hidden: true });
      expect(entry.codeTemplate).toContain("@expense{");
   });

   it("keeps legacy mandatory-off overrides inside history snapshots readable (coerced)", () => {
      const stored = {
         version: 2,
         groups: {},
         history: [
            {
               version: 1,
               actorId: "a",
               timestamp: "2026-12-06T00:00:00.000Z",
               snapshot: {
                  g1: {
                     automations: {
                        "order.create": { enabled: true, fields: { products: { required: false } } },
                     },
                  },
               },
            },
         ],
      };
      const parsed = parseChatAutomations(stored);
      expect(parsed.history).toHaveLength(1);
      expect(parsed.history[0].snapshot.g1.automations["order.create"].fields?.products)
         .toEqual({ required: true });
   });
});
