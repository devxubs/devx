import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@src/lib/auth";
import {
   extractGoogleDocId,
   mapToTemplateDraft,
   parseDocx,
} from "@src/lib/docxImport";

/**
 * Invoice-template import — parse only, never persists.
 *
 * Accepts either a .docx upload (multipart, field "file") or a
 * Google Docs share link (JSON { googleDocsUrl }). The document
 * is parsed and mapped server-side (client-parsed data is never
 * trusted), and the resulting template draft + conversion
 * report are returned for the user to preview and confirm in
 * the Settings UI. Saving happens only through the normal
 * settings flow after confirmation.
 *
 * Google Docs retrieval uses the document export endpoint,
 * which serves publicly shared documents ("Anyone with the
 * link"). The URL is validated strictly and the export URL is
 * constructed from the document id only — no arbitrary remote
 * fetching. Redirects are followed manually and only to Google
 * hosts. Private documents return an HTML sign-in page instead
 * of a .docx; that is detected and reported, never faked.
 */

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB upload cap
const MAX_FETCH_BYTES = 10 * 1024 * 1024; // 10 MB export cap

function badRequest(message: string) {
   return NextResponse.json({ error: message }, { status: 400 });
}

function hasZipMagic(bytes: Uint8Array): boolean {
   return (
      bytes.length > 4 &&
      bytes[0] === 0x50 && // P
      bytes[1] === 0x4b && // K
      bytes[2] === 0x03 &&
      bytes[3] === 0x04
   );
}

async function fetchGoogleDocx(docId: string): Promise<Uint8Array> {
   let url = `https://docs.google.com/document/d/${docId}/export?format=docx`;
   for (let hop = 0; hop < 4; hop++) {
      let res: Response;
      try {
         res = await fetch(url, { redirect: "manual" });
      } catch {
         throw new Error(
            "Could not reach Google Docs (network error). Check the connection and try again, or export the document as .docx and upload it instead.",
         );
      }
      if (res.status >= 300 && res.status < 400) {
         const location = res.headers.get("location");
         if (!location) break;
         const next = new URL(location);
         if (
            next.hostname !== "docs.google.com" &&
            !next.hostname.endsWith(".googleusercontent.com") &&
            !next.hostname.endsWith(".google.com")
         ) {
            throw new Error("Google Docs redirected to an unexpected address; the import was stopped.");
         }
         url = next.toString();
         continue;
      }
      if (res.status === 401 || res.status === 403 || res.status === 404) {
         throw new Error(
            "Google Docs refused access to that document. Make sure it is shared as “Anyone with the link can view”, or export it as .docx and upload it instead.",
         );
      }
      if (!res.ok) {
         throw new Error(
            `Google Docs returned an error (HTTP ${res.status}). The document may not be publicly shared — set it to “Anyone with the link can view”, or upload the .docx export instead.`,
         );
      }
      const declared = Number(res.headers.get("content-length") || 0);
      if (declared > MAX_FETCH_BYTES) {
         throw new Error("The exported document is larger than 10 MB and cannot be imported.");
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_FETCH_BYTES) {
         throw new Error("The exported document is larger than 10 MB and cannot be imported.");
      }
      if (!hasZipMagic(bytes)) {
         // A private document yields an HTML sign-in page here.
         throw new Error(
            "That document could not be downloaded — it is most likely not shared publicly. In Google Docs choose Share → “Anyone with the link” → Viewer, or export the document as .docx and upload it instead.",
         );
      }
      return bytes;
   }
   throw new Error("Google Docs redirected too many times; the import was stopped.");
}

export async function POST(request: NextRequest) {
   const gate = await requirePermission(request, [
      "settings",
      "setting",
      "setting_update_setting",
      "setting_update",
   ]);
   if (gate instanceof NextResponse) return gate;

   try {
      const contentType = request.headers.get("content-type") || "";
      let bytes: Uint8Array;
      let fallbackName: string;

      if (contentType.includes("multipart/form-data")) {
         const form = await request.formData();
         const file = form.get("file");
         if (!(file instanceof File)) {
            return badRequest("No file was uploaded.");
         }
         if (!/\.docx$/i.test(file.name)) {
            return badRequest("Only .docx files are supported. In Google Docs use File → Download → Microsoft Word (.docx).");
         }
         if (file.size > MAX_FILE_BYTES) {
            return badRequest("The file is larger than 5 MB. Please upload a smaller .docx document.");
         }
         bytes = new Uint8Array(await file.arrayBuffer());
         if (!hasZipMagic(bytes)) {
            return badRequest("The uploaded file is not a valid .docx document.");
         }
         fallbackName = file.name.replace(/\.docx$/i, "");
      } else {
         const body = await request.json().catch(() => null);
         const rawUrl = typeof body?.googleDocsUrl === "string" ? body.googleDocsUrl : "";
         const docId = extractGoogleDocId(rawUrl);
         if (!docId) {
            return badRequest(
               "That doesn't look like a Google Docs document link. Paste a link like https://docs.google.com/document/d/…/edit?usp=sharing.",
            );
         }
         try {
            bytes = await fetchGoogleDocx(docId);
         } catch (err) {
            return badRequest(err instanceof Error ? err.message : "Could not retrieve the document.");
         }
         fallbackName = "Imported from Google Docs";
      }

      let extracted;
      try {
         extracted = await parseDocx(bytes);
      } catch (err) {
         return badRequest(err instanceof Error ? err.message : "The document could not be parsed.");
      }
      const { draft, notes } = mapToTemplateDraft(extracted, fallbackName);
      return NextResponse.json({ draft, notes });
   } catch {
      return NextResponse.json(
         { error: "The import failed unexpectedly. Please try again." },
         { status: 500 },
      );
   }
}
