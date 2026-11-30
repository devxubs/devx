import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
   extractGoogleDocId,
   mapToTemplateDraft,
   parseDocx,
} from "../src/lib/docxImport";

const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Title"/></w:pPr>
      <w:r><w:rPr><w:b/><w:color w:val="7C3AED"/><w:sz w:val="44"/></w:rPr><w:t>ACME Traders — Tax Invoice</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>123 Market Street, Dhaka</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Item</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Qty</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Price</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Widget</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>500</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:r><w:t>Terms &amp; Conditions</w:t></w:r></w:p>
    <w:p><w:r><w:t>Goods once sold can be exchanged within 7 days.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Authorised signature: __________</w:t></w:r></w:p>
    <w:p><w:r><w:t>Thank you for your business!</w:t></w:r></w:p>
  </w:body>
</w:document>`;

async function buildDocx(documentXml: string, withImage = false): Promise<Uint8Array> {
   const zip = new JSZip();
   zip.file("word/document.xml", documentXml);
   if (withImage) zip.file("word/media/image1.png", new Uint8Array([137, 80, 78, 71]));
   return zip.generateAsync({ type: "uint8array" });
}

describe("parseDocx", () => {
   it("extracts paragraphs, tables, colours and images", async () => {
      const doc = await parseDocx(await buildDocx(DOCUMENT_XML, true));
      expect(doc.paragraphs[0].text).toBe("ACME Traders — Tax Invoice");
      expect(doc.paragraphs[0].bold).toBe(true);
      expect(doc.paragraphs[0].color).toBe("#7C3AED");
      expect(doc.tables).toHaveLength(1);
      expect(doc.tables[0].rows[0]).toEqual(["Item", "Qty", "Price"]);
      expect(doc.colors[0]).toBe("#7C3AED");
      expect(doc.imageCount).toBe(1);
      // Table cell text must not leak into the paragraph list.
      expect(doc.paragraphs.some((p) => p.text === "Widget")).toBe(false);
   });

   it("rejects a non-docx payload", async () => {
      await expect(parseDocx(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(/could not be read/);
   });

   it("rejects an empty document", async () => {
      const empty = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body></w:body></w:document>`;
      await expect(parseDocx(await buildDocx(empty))).rejects.toThrow(/empty/);
   });
});

describe("mapToTemplateDraft", () => {
   it("maps title, terms, footer and accent, and reports the rest", async () => {
      const doc = await parseDocx(await buildDocx(DOCUMENT_XML, true));
      const { draft, notes } = mapToTemplateDraft(doc, "Fallback Name");
      expect(draft.name).toBe("ACME Traders — Tax Invoice");
      expect(draft.invoiceHeader).toBe("ACME Traders — Tax Invoice");
      expect(draft.accentColor).toBe("#7C3AED");
      expect(draft.termsText).toContain("exchanged within 7 days");
      expect(draft.invoiceFooter).toBe("Thank you for your business!");
      const kinds = notes.map((n) => n.kind);
      expect(kinds).toContain("mapped");
      // The address paragraph and the embedded image are reported, not dropped.
      expect(notes.some((n) => n.kind === "unmapped" && /text block/.test(n.text))).toBe(true);
      expect(notes.some((n) => n.kind === "unmapped" && /image/.test(n.text))).toBe(true);
      expect(notes.some((n) => /Line-item table recognised/.test(n.text))).toBe(true);
   });
});

describe("extractGoogleDocId", () => {
   it("accepts standard share links", () => {
      expect(
         extractGoogleDocId(
            "https://docs.google.com/document/d/1AbC_dEf-GhIjKlMnOpQrStUvWxYz1234567/edit?usp=sharing",
         ),
      ).toBe("1AbC_dEf-GhIjKlMnOpQrStUvWxYz1234567");
   });
   it("rejects other hosts, sheets links and junk", () => {
      expect(extractGoogleDocId("https://example.com/document/d/1AbC_dEf-GhIjKlMnOpQrStUvWxYz1234567/edit")).toBeNull();
      expect(extractGoogleDocId("https://docs.google.com/spreadsheets/d/1AbC_dEf-GhIjKlMnOpQrStUvWxYz1234567/edit")).toBeNull();
      expect(extractGoogleDocId("not a url")).toBeNull();
      expect(extractGoogleDocId("http://docs.google.com/document/d/1AbC_dEf-GhIjKlMnOpQrStUvWxYz1234567/edit")).toBeNull();
   });
});
