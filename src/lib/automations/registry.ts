/**
 * Chat Automation registry — Phase B (configuration only).
 *
 * A static, typed catalogue of the automations the Chat
 * Automation Engine will eventually offer. This module is
 * METADATA ONLY: it describes each module's existing create
 * route — its permission gate, its route-supported fields,
 * which of them the route requires, and which values the
 * route generates itself — so group configuration can be
 * validated against reality. It contains no execution
 * handlers and duplicates no POS business logic.
 *
 * Every field note below was verified against the actual
 * POST handler (December 2026 audit). Where a route's
 * behavior is a known weakness (client-provided order line
 * prices, purchases accepting an empty items array), the
 * registry DOCUMENTS it — Phase B does not change any
 * route's behavior.
 */

export type AutomationFieldType =
   | "string"
   | "text"
   | "number"
   | "money"
   | "boolean"
   | "select"
   | "entity"
   | "line-items";

export interface AutomationFieldDef {
   /** Body key the route reads (dotted for nested objects, e.g. "pricing.discount"). */
   key: string;
   label: string;
   type: AutomationFieldType;
   /**
    * "input" — a value the caller supplies.
    * "server-generated" — the route assigns it; never a
    * user-required field and never configurable.
    */
   kind: "input" | "server-generated";
   /** Required BY THE ROUTE today (the route 400s without it). */
   required: boolean;
   /**
    * A future automation validator should require this even
    * though the route does not (documented route gap). Not
    * enforced anywhere in Phase B.
    */
   automationRequired?: boolean;
   /** Whether a group configuration may set a default for this field. */
   supportsDefault: boolean;
   /** Allowed values for "select" fields, where the route/UI fixes them. */
   options?: readonly string[];
   /** Verified route-behavior note. */
   note?: string;
}

export interface AutomationDefinition {
   /** Stable registry ID — stored in configuration; never rename. */
   id: string;
   name: string;
   description: string;
   /** Audit entity type the create route writes. */
   entityType: string;
   /** The existing create endpoint this automation describes. */
   createRoute: string;
   /** The create route's exact requirePermission candidate list. */
   createPermissions: readonly string[];
   /** Whether a post-execution summary message is meaningful for this module. */
   supportsSummary: boolean;
   fields: readonly AutomationFieldDef[];
}

const CUSTOMER: AutomationDefinition = {
   id: "customer.create",
   name: "Create Customer",
   description: "Adds a new customer record.",
   entityType: "CUSTOMER",
   createRoute: "/api/customers",
   // The create route reuses the VIEW candidate list — there
   // is no customer_create key. Preserved exactly as-is.
   createPermissions: ["customers", "customer", "customer_view_customer"],
   supportsSummary: true,
   fields: [
      { key: "name", label: "Customer Name", type: "string", kind: "input", required: true, supportsDefault: false },
      {
         key: "phone", label: "Phone", type: "string", kind: "input", required: false, supportsDefault: false,
         note: "Route validates the format (7–15 digits, optional +, spaces/dashes stripped) and rejects a duplicate phone with 409.",
      },
      { key: "email", label: "Email", type: "string", kind: "input", required: false, supportsDefault: false },
      { key: "address", label: "Address", type: "text", kind: "input", required: false, supportsDefault: false },
      {
         key: "customId", label: "Customer ID", type: "string", kind: "server-generated", required: false, supportsDefault: false,
         note: "Assigned by the route (CUS_N sequence).",
      },
   ],
};

const SUPPLIER: AutomationDefinition = {
   id: "supplier.create",
   name: "Create Supplier",
   description: "Adds a new supplier record.",
   entityType: "SUPPLIER",
   createRoute: "/api/suppliers",
   createPermissions: ["suppliers", "supplier", "supplier_create"],
   supportsSummary: true,
   fields: [
      { key: "name", label: "Supplier Name", type: "string", kind: "input", required: true, supportsDefault: false },
      {
         key: "phone", label: "Phone", type: "string", kind: "input", required: false, supportsDefault: false,
         note: "The route performs NO phone-format validation and NO duplicate detection (unlike customers).",
      },
      { key: "email", label: "Email", type: "string", kind: "input", required: false, supportsDefault: false },
      { key: "address", label: "Address", type: "text", kind: "input", required: false, supportsDefault: false },
      {
         key: "customId", label: "Supplier ID", type: "string", kind: "server-generated", required: false, supportsDefault: false,
         note: "Assigned by the route (SUP_N sequence).",
      },
   ],
};

const EXPENSE: AutomationDefinition = {
   id: "expense.create",
   name: "Create Expense",
   description: "Records an expense. The model has no payment-method field and no separate date field — the date is the creation timestamp.",
   entityType: "EXPENSE",
   createRoute: "/api/expenses",
   createPermissions: ["expenses", "expense", "expense_create"],
   supportsSummary: true,
   fields: [
      { key: "type", label: "Expense Type", type: "string", kind: "input", required: true, supportsDefault: true, note: "Free-text category in the existing route." },
      {
         key: "amount", label: "Amount", type: "money", kind: "input", required: true, supportsDefault: false,
         note: "Route requires a positive number; non-numeric or ≤ 0 is a 400.",
      },
      { key: "note", label: "Note", type: "text", kind: "input", required: false, supportsDefault: false },
      {
         key: "customId", label: "Expense ID", type: "string", kind: "server-generated", required: false, supportsDefault: false,
         note: "Assigned by the route (EXP_N sequence).",
      },
   ],
};

const ASSET: AutomationDefinition = {
   id: "asset.create",
   name: "Create Asset",
   description: "Adds a business asset record.",
   entityType: "ASSET",
   createRoute: "/api/assets",
   createPermissions: ["assets", "asset", "asset_create"],
   supportsSummary: true,
   fields: [
      { key: "name", label: "Asset Name", type: "string", kind: "input", required: true, supportsDefault: false },
      { key: "category", label: "Category", type: "string", kind: "input", required: false, supportsDefault: true },
      {
         key: "value", label: "Value", type: "money", kind: "input", required: false, supportsDefault: false,
         note: "Existing route behavior: value is stored as parseFloat(value) || 0 — an invalid value silently becomes 0.",
      },
      { key: "description", label: "Description", type: "text", kind: "input", required: false, supportsDefault: false },
      {
         key: "customId", label: "Asset ID", type: "string", kind: "server-generated", required: false, supportsDefault: false,
         note: "Assigned by the route (AST_N sequence).",
      },
   ],
};

const PRODUCT: AutomationDefinition = {
   id: "product.create",
   name: "Create Product",
   description: "Adds a product, with category handling and initial stock applied by the existing route inside its transaction.",
   entityType: "PRODUCT",
   createRoute: "/api/products",
   createPermissions: ["products", "product", "product_create"],
   supportsSummary: true,
   fields: [
      { key: "productName", label: "Product Name", type: "string", kind: "input", required: true, supportsDefault: false },
      { key: "regularPrice", label: "Regular Price", type: "money", kind: "input", required: true, supportsDefault: false },
      { key: "salePrice", label: "Sale Price", type: "money", kind: "input", required: false, supportsDefault: false },
      { key: "costPrice", label: "Cost Price", type: "money", kind: "input", required: false, supportsDefault: false },
      { key: "wholesalePrice", label: "Wholesale Price", type: "money", kind: "input", required: false, supportsDefault: false },
      { key: "dealerPrice", label: "Dealer Price", type: "money", kind: "input", required: false, supportsDefault: false },
      {
         key: "quantity", label: "Initial Quantity", type: "number", kind: "input", required: false, supportsDefault: false,
         note: "Initial stock, applied by the route inside its create transaction.",
      },
      { key: "lowStockAlert", label: "Low Stock Alert", type: "number", kind: "input", required: false, supportsDefault: true },
      {
         key: "productType", label: "Product Type", type: "select", kind: "input", required: false, supportsDefault: true,
         options: ["Simple", "Variable"], note: "Route default: Simple.",
      },
      {
         key: "taxMode", label: "Tax Mode", type: "select", kind: "input", required: false, supportsDefault: true,
         options: ["EXCLUSIVE", "INCLUSIVE"], note: "Route default: EXCLUSIVE.",
      },
      { key: "taxRate", label: "Tax Rate (%)", type: "number", kind: "input", required: false, supportsDefault: true },
      { key: "discountPercentage", label: "Discount (%)", type: "number", kind: "input", required: false, supportsDefault: true },
      { key: "brand", label: "Brand", type: "string", kind: "input", required: false, supportsDefault: true },
      { key: "manufacturer", label: "Manufacturer", type: "string", kind: "input", required: false, supportsDefault: true },
      { key: "isFeatured", label: "Featured", type: "boolean", kind: "input", required: false, supportsDefault: true, note: "Route default: false." },
      {
         key: "status", label: "Status", type: "string", kind: "input", required: false, supportsDefault: false,
         note: "Route default: ACTIVE.",
      },
      {
         key: "productSku", label: "SKU", type: "string", kind: "input", required: false, supportsDefault: false,
         note: "Accepted when supplied; the route generates it automatically when omitted (autoGenerateSku). Never user-required.",
      },
      {
         key: "barcode", label: "Barcode", type: "string", kind: "input", required: false, supportsDefault: false,
         note: "Accepted when supplied; the route generates it automatically when omitted (autoGenerateBarcode). Never user-required.",
      },
      {
         key: "productCode", label: "Product Code", type: "string", kind: "input", required: false, supportsDefault: false,
         note: "Accepted when supplied; generated by the route when omitted. Never user-required.",
      },
   ],
};

const PURCHASE: AutomationDefinition = {
   id: "purchase.create",
   name: "Create Purchase",
   description: "Records a purchase; all money totals are recomputed by the existing route and stock increases inside its transaction.",
   entityType: "PURCHASE",
   createRoute: "/api/purchases",
   createPermissions: ["purchases", "purchase", "purchase_create"],
   supportsSummary: true,
   fields: [
      {
         key: "supplierId", label: "Supplier", type: "entity", kind: "input", required: false, supportsDefault: false,
         note: "Optional — the Purchase model allows a null supplier; the route stores supplierId || null.",
      },
      {
         key: "invoice", label: "Invoice Number", type: "string", kind: "input", required: false, supportsDefault: false,
         note: "Stored as an empty string when omitted.",
      },
      {
         key: "items", label: "Items", type: "line-items", kind: "input", required: false, automationRequired: true, supportsDefault: false,
         note: "Items are { productId, variantId?, quantity, price }. KNOWN ROUTE GAP (documented, not changed in Phase B): the route defaults items to [] and accepts an empty array; a future automation validator should require at least one item.",
      },
      { key: "othersCost", label: "Other Costs", type: "money", kind: "input", required: false, supportsDefault: false, note: "Route default: 0." },
      { key: "discount", label: "Discount", type: "money", kind: "input", required: false, supportsDefault: false, note: "Route default: 0." },
      {
         key: "paid", label: "Amount Paid", type: "money", kind: "input", required: false, supportsDefault: false,
         note: "Route default: 0. Overpayment becomes unallocated supplier credit (existing route behavior).",
      },
      { key: "note", label: "Note", type: "text", kind: "input", required: false, supportsDefault: false },
      {
         key: "date", label: "Purchase Date", type: "string", kind: "input", required: false, supportsDefault: false,
         note: "Format yyyy-MM-dd. The model has no date column — the route stores it as the purchase's createdAt at midday UTC.",
      },
      {
         key: "customId", label: "Purchase ID", type: "string", kind: "server-generated", required: false, supportsDefault: false,
         note: "Assigned by the route (PUR_N sequence). Totals (productAmount, total, due) are always recomputed server-side.",
      },
   ],
};

const ORDER: AutomationDefinition = {
   id: "order.create",
   name: "Create Order",
   description: "Creates a sales order through the existing order route, including its stock and status behavior.",
   entityType: "ORDER",
   createRoute: "/api/orders",
   createPermissions: ["orders", "order", "order_create"],
   supportsSummary: true,
   fields: [
      {
         key: "customer", label: "Customer", type: "entity", kind: "input", required: false, supportsDefault: false,
         note: "Optional. May reference an existing customer or carry { name, phone } — the route dedupes by phone and auto-creates the customer inside its transaction.",
      },
      {
         key: "products", label: "Products", type: "line-items", kind: "input", required: true, automationRequired: true, supportsDefault: false,
         note: "Lines are { id (product), variantId?, quantity, price }. The route 400s on an empty list. KNOWN INTEGRITY CONCERN (documented, not handled in Phase B): line prices are client-provided today and the route recomputes totals FROM them; a future execution phase must re-resolve prices server-side.",
      },
      {
         key: "status", label: "Status", type: "select", kind: "input", required: false, supportsDefault: false,
         note: "Defaults to PENDING. Must resolve against the effective order-status registry (system statuses + active custom statuses); unknown or inactive values are a 400.",
      },
      { key: "pricing.discount", label: "Discount", type: "money", kind: "input", required: false, supportsDefault: false },
      { key: "pricing.deliveryCharge", label: "Delivery Charge", type: "money", kind: "input", required: false, supportsDefault: false },
      { key: "pricing.advancePayment", label: "Advance Payment", type: "money", kind: "input", required: false, supportsDefault: false },
      {
         key: "pricing.paymentMethod", label: "Payment Method", type: "select", kind: "input", required: false, supportsDefault: false,
         note: "Must be one of the store's active configured payment methods (validated by the route).",
      },
      { key: "orderNote", label: "Order Note", type: "text", kind: "input", required: false, supportsDefault: false },
      { key: "orderSource", label: "Order Source", type: "string", kind: "input", required: false, supportsDefault: true },
      {
         key: "customId", label: "Order Number", type: "string", kind: "server-generated", required: false, supportsDefault: false,
         note: "Assigned by the route (ORD_N sequence). Subtotal/total/due are recomputed by the route from the submitted lines and pricing.",
      },
   ],
};

export const AUTOMATION_REGISTRY: readonly AutomationDefinition[] = [
   CUSTOMER,
   SUPPLIER,
   EXPENSE,
   ASSET,
   PRODUCT,
   PURCHASE,
   ORDER,
];

/**
 * A field is MANDATORY when the automation cannot function
 * without it: either the route itself requires it (the
 * route 400s without it), or it is marked
 * automationRequired where the route has a documented gap
 * (today: purchase items, which the route accepts as an
 * empty array). Mandatory fields are always Required —
 * group configuration can never make them Optional, and
 * the server rejects any attempt to store otherwise.
 * Server-generated fields are never mandatory.
 */
export function isMandatoryField(
   def: AutomationDefinition,
   fieldKey: string,
): boolean {
   const field = def.fields.find((f) => f.key === fieldKey);
   return (
      field !== undefined &&
      field.kind === "input" &&
      (field.required || field.automationRequired === true)
   );
}

export const AUTOMATION_IDS: ReadonlySet<string> = new Set(
   AUTOMATION_REGISTRY.map((d) => d.id),
);

export function getAutomationDefinition(
   id: string,
): AutomationDefinition | undefined {
   return AUTOMATION_REGISTRY.find((d) => d.id === id);
}
