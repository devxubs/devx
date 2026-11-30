import JSZip from "jszip";

/**
 * DOCX → DevX invoice-template import.
 *
 * A .docx (including one exported from Google Docs) is parsed
 * into a small structured extraction — paragraphs with their
 * run formatting, tables, the colours and fonts used, and the
 * embedded image count — and then mapped onto the fields a
 * DevX custom invoice template actually has (see
 * customInvoiceTemplates.ts): a name, an accent colour, the
 * invoice header/footer texts and the terms text. A DevX
 * template is a set of overrides on one of the built-in
 * layouts, so the document's own free-form layout cannot be
 * reproduced — and is never faked. Everything the mapper
 * could not place is reported back as an explicit conversion
 * note, so nothing is silently discarded.
 *
 * This module is pure parsing/mapping: no fetching, no
 * persistence. The API route owns transport and auth.
 */

export interface ExtractedParagraph {
   text: string;
   bold: boolean;
   color: string | null; // #RRGGBB
   fontSizePt: number | null;
   align: string | null;
   style: string | null; // paragraph style id, e.g. "Title"
}

export interface ExtractedDocument {
   paragraphs: ExtractedParagraph[];
   tables: { rows: string[][] }[];
   /** #RRGGBB colours ranked by use, black/white excluded. */
   colors: string[];
   fonts: string[];
   imageCount: number;
}

export interface ImportedTemplateDraft {
   name: string;
   accentColor?: string;
   invoiceHeader?: string;
   invoiceFooter?: string;
   termsText?: string;
}

export interface ConversionNote {
   kind: "mapped" | "info" | "unmapped";
   text: string;
}

const MAX_TEXT = 500; // matches the custom-template field caps
const MAX_TERMS = 2000;

function decodeXml(text: string): string {
   return text
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&amp;/g, "&");
}

function attr(xml: string, name: string): string | null {
   const m = xml.match(new RegExp(`${name}="([^"]*)"`));
   return m ? m[1] : null;
}

function parseParagraph(xml: string): ExtractedParagraph {
   const pPr = xml.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] || "";
   const style = attr(pPr.match(/<w:pStyle[^>]*>/)?.[0] || "", "w:val");
   const align = attr(pPr.match(/<w:jc[^>]*>/)?.[0] || "", "w:val");
   let text = "";
   let bold = false;
   let color: string | null = null;
   let fontSizePt: number | null = null;
   for (const run of xml.match(/<w:r>[\s\S]*?<\/w:r>|<w:r\/>/g) || []) {
      const rPr = run.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] || "";
      if (/<w:b\s*\/?>/.test(rPr) && !/<w:b[^>]*w:val="(?:false|0)"/.test(rPr)) {
         bold = true;
      }
      const c = attr(rPr.match(/<w:color[^>]*>/)?.[0] || "", "w:val");
      if (c && /^[0-9A-Fa-f]{6}$/.test(c) && !color) color = `#${c.toUpperCase()}`;
      const sz = attr(rPr.match(/<w:sz[^>]*>/)?.[0] || "", "w:val");
      if (sz && fontSizePt === null) {
         const half = Number(sz);
         if (Number.isFinite(half) && half > 0) fontSizePt = half / 2;
      }
      for (const t of run.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || []) {
         text += decodeXml(t.replace(/<[^>]+>/g, ""));
      }
      if (/<w:tab\s*\/?>/.test(run)) text += " ";
      if (/<w:br\s*\/?>/.test(run)) text += " ";
   }
   return { text: text.trim(), bold, color, fontSizePt, align, style };
}

/** Parse a .docx file's bytes into the structured extraction. */
export async function parseDocx(
   data: ArrayBuffer | Uint8Array,
): Promise<ExtractedDocument> {
   let zip: JSZip;
   try {
      zip = await JSZip.loadAsync(data);
   } catch {
      throw new Error("The file could not be read as a .docx document (it may be corrupted).");
   }
   const docFile = zip.file("word/document.xml");
   if (!docFile) {
      throw new Error("The file is not a valid .docx document (word/document.xml is missing).");
   }
   const xml = await docFile.async("string");

   // Tables first (their paragraphs are excluded from the
   // top-level paragraph list so cell text is not double-counted
   // as body text).
   const tables: ExtractedDocument["tables"] = [];
   const tableRanges: [number, number][] = [];
   for (const m of xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)) {
      tableRanges.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
      const rows: string[][] = [];
      for (const tr of m[0].match(/<w:tr>[\s\S]*?<\/w:tr>|<w:tr\/>/g) || []) {
         const cells: string[] = [];
         for (const tc of tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []) {
            const cellParas = (tc.match(/<w:p>[\s\S]*?<\/w:p>|<w:p\/>/g) || []).map(
               (p) => parseParagraph(p).text,
            );
            cells.push(cellParas.filter(Boolean).join(" "));
         }
         if (cells.some((c) => c !== "")) rows.push(cells);
      }
      if (rows.length) tables.push({ rows });
   }

   const paragraphs: ExtractedParagraph[] = [];
   for (const m of xml.matchAll(/<w:p>[\s\S]*?<\/w:p>|<w:p\/>/g)) {
      const idx = m.index ?? 0;
      if (tableRanges.some(([a, b]) => idx >= a && idx < b)) continue;
      const p = parseParagraph(m[0]);
      if (p.text) paragraphs.push(p);
   }

   const colorCounts = new Map<string, number>();
   for (const m of xml.matchAll(/<w:color[^>]*w:val="([0-9A-Fa-f]{6})"/g)) {
      const hex = `#${m[1].toUpperCase()}`;
      if (hex === "#000000" || hex === "#FFFFFF") continue;
      colorCounts.set(hex, (colorCounts.get(hex) || 0) + 1);
   }
   const colors = [...colorCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([hex]) => hex);

   const fonts = [
      ...new Set(
         [...xml.matchAll(/<w:rFonts[^>]*w:ascii="([^"]+)"/g)].map((m) => m[1]),
      ),
   ].slice(0, 5);

   const imageCount = Object.keys(zip.files).filter((name) =>
      /^word\/media\/[^/]+$/.test(name),
   ).length;

   if (!paragraphs.length && !tables.length) {
      throw new Error("The document appears to be empty — no text or tables were found in it.");
   }
   return { paragraphs, tables, colors, fonts, imageCount };
}

const TERMS_HEADING = /^(terms|terms\s*&\s*conditions|terms and conditions|warranty|return policy|refund policy)\b/i;
const THANK_YOU = /thank you|thanks for/i;
const SIGNATURE = /signature|authori[sz]ed signatory/i;
const BARCODE_QR = /barcode|qr code/i;

/** Map an extraction onto a custom-template draft + report. */
export function mapToTemplateDraft(
   doc: ExtractedDocument,
   fallbackName: string,
): { draft: ImportedTemplateDraft; notes: ConversionNote[] } {
   const notes: ConversionNote[] = [];
   const paras = doc.paragraphs;
   const consumed = new Set<number>();

   // Title: a Title-styled or large/bold first paragraph.
   const first = paras[0];
   const looksLikeTitle =
      first &&
      (first.style === "Title" ||
         (first.fontSizePt !== null && first.fontSizePt >= 16) ||
         (first.bold && first.text.length <= 80));
   const titleText = looksLikeTitle ? first.text : null;
   if (titleText) consumed.add(0);

   const draft: ImportedTemplateDraft = {
      name: (titleText || fallbackName || "Imported Template").slice(0, 60),
   };
   if (titleText) {
      draft.invoiceHeader = titleText.slice(0, MAX_TEXT);
      notes.push({
         kind: "mapped",
         text: `Document title “${titleText}” → template name and invoice header subtitle.`,
      });
   }

   // Terms: paragraphs following a terms/warranty heading.
   const termsIdx = paras.findIndex((p) => TERMS_HEADING.test(p.text));
   if (termsIdx >= 0) {
      consumed.add(termsIdx);
      const body: string[] = [];
      for (let i = termsIdx + 1; i < paras.length; i++) {
         if (consumed.has(i)) continue;
         if (THANK_YOU.test(paras[i].text)) break;
         body.push(paras[i].text);
         consumed.add(i);
         if (body.join("\n").length >= MAX_TERMS) break;
      }
      if (body.length) {
         draft.termsText = body.join("\n").slice(0, MAX_TERMS);
         notes.push({
            kind: "mapped",
            text: "Terms / warranty section → the template's terms & conditions text.",
         });
      }
   }

   // Footer: a thank-you line.
   const thanksIdx = paras.findIndex((p) => THANK_YOU.test(p.text));
   if (thanksIdx >= 0 && !consumed.has(thanksIdx)) {
      draft.invoiceFooter = paras[thanksIdx].text.slice(0, MAX_TEXT);
      consumed.add(thanksIdx);
      notes.push({
         kind: "mapped",
         text: "Thank-you line → the template's closing note (invoice footer).",
      });
   }

   // Accent: the document's most-used real colour.
   if (doc.colors.length) {
      draft.accentColor = doc.colors[0];
      notes.push({
         kind: "mapped",
         text: `Most-used document colour ${doc.colors[0]} → the template's accent colour.`,
      });
   } else {
      notes.push({
         kind: "info",
         text: "No accent colour found in the document — the template will use the store's current accent.",
      });
   }

   // Items table: recognised by its header row.
   for (const table of doc.tables) {
      const header = (table.rows[0] || []).join(" ").toLowerCase();
      const isItems =
         /(item|product|description)/.test(header) &&
         /(qty|quantity)/.test(header) &&
         /(price|amount|rate)/.test(header);
      if (isItems) {
         notes.push({
            kind: "mapped",
            text: `Line-item table recognised (${table.rows.length} rows × ${(table.rows[0] || []).length} columns) — DevX renders invoice line items from each order's data in the same structure.`,
         });
      } else {
         notes.push({
            kind: "unmapped",
            text: `A table (${table.rows.length} rows) could not be matched to an invoice section and was not converted — check whether its content belongs in the header, footer or terms.`,
         });
      }
   }

   const fullText = paras.map((p) => p.text).join("\n");
   if (SIGNATURE.test(fullText)) {
      notes.push({
         kind: "info",
         text: "The document includes a signature area — controlled by the “Print Signature Authorization Line” element in the builder.",
      });
   }
   if (BARCODE_QR.test(fullText)) {
      notes.push({
         kind: "info",
         text: "The document mentions a barcode / QR code — controlled by the “Print Barcode / QR Code” element in the builder.",
      });
   }
   if (doc.imageCount > 0) {
      notes.push({
         kind: "unmapped",
         text: `${doc.imageCount} embedded image(s) (for example a logo) could not be imported — invoice templates use the store logo from General Store settings.`,
      });
   }
   if (doc.fonts.length) {
      notes.push({
         kind: "info",
         text: `Document fonts (${doc.fonts.join(", ")}) are not carried over — templates render in their base layout's fonts.`,
      });
   }

   const leftovers = paras.filter((_, i) => !consumed.has(i));
   if (leftovers.length) {
      notes.push({
         kind: "unmapped",
         text: `${leftovers.length} text block(s) did not map to a template field (store details, addresses and totals are filled from your store settings and each order at print time). First block: “${leftovers[0].text.slice(0, 90)}${leftovers[0].text.length > 90 ? "…" : ""}”`,
      });
   }

   return { draft, notes };
}

/** Strict Google Docs URL → document id (null when invalid). */
export function extractGoogleDocId(rawUrl: string): string | null {
   let url: URL;
   try {
      url = new URL(rawUrl.trim());
   } catch {
      return null;
   }
   if (url.protocol !== "https:") return null;
   if (url.hostname !== "docs.google.com") return null;
   const m = url.pathname.match(/^\/document\/d\/([a-zA-Z0-9_-]{10,})(?:\/|$)/);
   return m ? m[1] : null;
}
