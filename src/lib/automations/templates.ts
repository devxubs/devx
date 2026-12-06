import {
   AUTOMATION_REGISTRY,
   getAutomationDefinition,
   type AutomationDefinition,
   type AutomationFieldDef,
} from "./registry";

/**
 * Default code templates for the Chat Automations
 * (Phase B UI redesign).
 *
 * Each automation has ONE plain-text command template:
 *
 *   @order{
 *     ...
 *   }
 *
 * Templates are configuration DATA — readable, editable
 * command text for a future execution phase. Nothing in
 * this module (or anywhere in Phase B) parses or evaluates
 * them.
 *
 * Templates are generated from the registry metadata:
 * only route-supported INPUT fields appear, required
 * fields first, then an "// Optional" group. Fields the
 * route generates itself (server-generated kind, plus the
 * product code/SKU/barcode the route auto-generates when
 * omitted) never appear as editable lines.
 *
 * The Order template follows the brief-specified flat
 * customer shape (customer ID OR flat name/phone/address),
 * which is why it is composed explicitly below instead of
 * from the registry's single "customer" entity field.
 */

/** The command name for an automation ID: "order.create" → "order". */
export function automationCommandName(automationId: string): string {
   return automationId.split(".")[0];
}

/** The required template prefix, e.g. "@order{". */
export function automationTemplatePrefix(automationId: string): string {
   return `@${automationCommandName(automationId)}{`;
}

/**
 * Product fields the route auto-generates when omitted
 * (see their registry notes). They are route-supported
 * inputs, but a template must not present them as fields
 * the user has to fill in.
 */
export const AUTO_GENERATED_WHEN_OMITTED = new Set(["productSku", "barcode", "productCode"]);

function placeholderFor(def: AutomationDefinition, field: AutomationFieldDef): string {
   if (field.key === "name") {
      if (def.id === "supplier.create") return '"Supplier Name"';
      if (def.id === "asset.create") return '"Asset Name"';
      return '"Customer Name"';
   }
   const byField: Record<string, string> = {
      phone: '"017XXXXXXXX"',
      email: '""',
      address: '"Dhaka"',
      type: '"Office Supplies"',
      amount: "500",
      note: '""',
      category: '""',
      value: "0",
      description: '""',
      productName: '"Product Name"',
      regularPrice: "1000",
      salePrice: "0",
      costPrice: "0",
      wholesalePrice: "0",
      dealerPrice: "0",
      quantity: "10",
      lowStockAlert: "5",
      productType: '"Simple"',
      taxMode: '"EXCLUSIVE"',
      taxRate: "0",
      discountPercentage: "0",
      brand: '""',
      manufacturer: '""',
      isFeatured: "false",
      status: '"ACTIVE"',
      supplierId: '"SUPPLIER_ID"',
      invoice: '""',
      othersCost: "0",
      discount: "0",
      paid: "0",
      date: '"2026-01-01"',
      orderSource: '""',
   };
   if (field.key === "items") {
      return '[\n    "PRODUCT_ID_1",\n    "PRODUCT_ID_2"\n  ]';
   }
   if (field.key === "pricing.discount" || field.key === "pricing.deliveryCharge" || field.key === "pricing.advancePayment") {
      return "0";
   }
   if (field.key === "pricing.paymentMethod") return '"Cash"';
   if (field.key === "orderNote") return '""';
   return byField[field.key] ?? '""';
}

function fieldLine(def: AutomationDefinition, field: AutomationFieldDef): string {
   return `  ${field.key}: ${placeholderFor(def, field)}`;
}

/**
 * The Order template, exactly as specified: a flat
 * customer shape — an existing Customer ID in "customer",
 * OR the flat name/phone/address fields the route can
 * dedupe/create from — a list of Product IDs (one entry
 * per ID), and a registered order status.
 */
const ORDER_TEMPLATE = `@order{
  customer: "CUSTOMER_ID",
  name: "Rahim",
  phone: "017XXXXXXXX",
  address: "Dhaka",
  products: [
    "PRODUCT_ID_1",
    "PRODUCT_ID_2"
  ],
  status: "PENDING"
}`;

function buildFromRegistry(def: AutomationDefinition): string {
   const editable = def.fields.filter(
      (f) =>
         f.kind === "input" &&
         !AUTO_GENERATED_WHEN_OMITTED.has(f.key) &&
         // The order body groups money under "pricing" and
         // takes "products"/"customer" shapes the flat
         // brief template covers explicitly.
         def.id !== "order.create",
   );
   const required = editable.filter((f) => f.required);
   const optional = editable.filter((f) => !f.required);
   const lines: string[] = [`@${automationCommandName(def.id)}{`];
   required.forEach((f, i) => {
      lines.push(fieldLine(def, f) + (i < required.length - 1 || optional.length ? "," : ""));
   });
   if (optional.length) {
      lines.push("  // Optional");
      optional.forEach((f, i) => {
         lines.push(fieldLine(def, f) + (i < optional.length - 1 ? "," : ""));
      });
   }
   lines.push("}");
   return lines.join("\n");
}

const TEMPLATE_OVERRIDES: Record<string, string> = {
   "order.create": ORDER_TEMPLATE,
};

export function getDefaultTemplate(automationId: string): string | undefined {
   const def = getAutomationDefinition(automationId);
   if (!def) return undefined;
   return TEMPLATE_OVERRIDES[automationId] ?? buildFromRegistry(def);
}

export const DEFAULT_TEMPLATES: Readonly<Record<string, string>> =
   Object.fromEntries(
      AUTOMATION_REGISTRY.map((def) => [def.id, getDefaultTemplate(def.id)!]),
   );
