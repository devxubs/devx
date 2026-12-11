import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { warehousePickupView, providerChargeQuoteView, resolveDefaultCodChargePercent, DEFAULT_COD_CHARGE_PERCENT_KEY } from "../src/lib/courierSubmission";
const tab = readFileSync("src/Pages/admin/Settings/Tabs/CourierTab.tsx", "utf8");
describe("Batch E pickup & COD", () => {
  it("warehouse displays supported fields", () => {
    const v = warehousePickupView({ id:"1", name:"Main", code:"WH1", address:"Dhaka", phone:"01", isDefault:true, district:"X" });
    expect(v).toMatchObject({ name:"Main", code:"WH1", address:"Dhaka", phone:"01", isDefault:true });
  });
  it("missing pickup fields not fabricated", () => {
    const v = warehousePickupView({ id:"1", name:"Main" });
    expect(v.address).toBeNull(); expect(v.phone).toBeNull();
    expect(v.missingPickupFields).toContain("District");
    expect(JSON.stringify(v)).not.toContain("Dhaka");
  });
  it("pickup CRUD exposed (Batch 3), admin-gated in UI", () => {
    const section = tab.slice(tab.indexOf("courier-pickup-warehouse"), tab.indexOf("courier-cod-charges"));
    expect(section).toContain("Add pickup location");
    expect(tab).toContain("/api/courier/pickup-locations");
    expect(section).toContain("credentials &&");
  });
  it("COD reference key/value preserved", () => {
    expect(DEFAULT_COD_CHARGE_PERCENT_KEY).toBe("defaultCodChargePercent");
    expect(resolveDefaultCodChargePercent({ defaultCodChargePercent: 1.5 })).toBe(1.5);
    expect(tab).toContain('onConfigChange("defaultCodChargePercent"');
  });
  it("unavailable charges not zero", () => {
    const rows = providerChargeQuoteView();
    expect(rows.find(r=>r.adapterId==="pathao")?.chargeQuote).toBe("supported");
    expect(rows.find(r=>r.adapterId==="steadfast")?.chargeQuote).toBe("unavailable");
    expect(tab).toContain("never shown as zero");
  });
  it("no charges affect totals/invoices", () => {
    expect(tab).toContain("never change order totals");
    expect(tab).not.toMatch(/order\.total\s*=|invoice.*defaultCodChargePercent/);
  });
  it("main Save workflow: parent onConfigChange, no separate save in sections", () => {
    const section = tab.slice(tab.indexOf("courier-cod-charges"), tab.indexOf("tracking-status"));
    expect(section).not.toMatch(/Save Settings|>Save</);
  });
});
