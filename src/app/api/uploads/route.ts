import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession, requirePermission } from "@src/lib/auth";
import { sniffImageType } from "@src/lib/imageSignature";
import { saveFile } from "@src/lib/storage";

// Phase 5, §5.3 (IMG-01): real file storage for NEW uploads.
//
// Until now product images lived inside the database — the product
// form stored `blob:` object URLs (dead after the browser session)
// and seeded/legacy data carries base64 data-URLs. New uploads now
// go through this route: the file is validated and written to disk,
// and only its URL ("/uploads/<file>") is stored on the record.
// Existing data-URL images are untouched and keep rendering.
//
// Storage: UPLOAD_DIR env var, default <project>/public/uploads.
// Files are served at /uploads/<file> by the route handler in
// src/app/uploads/[filename] (NOT by Next.js static public/
// serving, which ignores files added after the production server
// started — freshly uploaded images 404'd until a restart).
//
// HONEST LIMITATION: local disk is NOT persistent on serverless or
// ephemeral hosts (e.g. Vercel) — uploads would vanish between
// deployments/instances. A production multi-instance deployment
// needs object storage (S3 / Cloudinary / R2); that step needs
// provider credentials and is intentionally NOT implemented here.
//
// Validation: raster image types only (SVG is excluded on purpose —
// an uploaded SVG can carry script and would be served same-origin),
// extension derived from the validated MIME type (never from the
// client-supplied filename), 5 MB cap matching the product form's
// stated limit, random filename (no user input in the path).
// Follow-up round: the declared MIME type and size are
// client-supplied, so the payload's magic bytes are additionally
// verified against the declared type (src/lib/imageSignature.ts)
// and the 5 MB cap is re-checked against the actual buffer length.

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
   "image/png": ".png",
   "image/jpeg": ".jpg",
   "image/webp": ".webp",
   "image/gif": ".gif",
   "image/avif": ".avif",
};

export async function POST(request: NextRequest) {
   // P4-14: the gate accepts the product family in the same style as
   // the product routes — holders of product_create OR
   // product_update may upload. Previously only product_create was
   // accepted, so staff who can edit products (but not create them)
   // got a 403 when attaching an image during an edit.
   // Limited Settings (Profile): the profile-picture uploader
   // passes ?purpose=profile-picture — changing your own picture
   // is available to every ACTIVE account by design, so that
   // purpose requires an active session instead of a
   // product/settings permission. The stored path only ever
   // reaches the caller's own User.image via the self-scoped
   // profile-picture endpoint. The image validation below
   // (raster types, magic-byte sniffing, size cap, generated
   // filename) is unchanged for every caller.
   const gate =
      request.nextUrl.searchParams.get("purpose") === "profile-picture"
         ? await requireActiveSession(request)
         : await requirePermission(request, [
              "products",
              "product",
              "product_create",
              "product_update",
              // Phase 4 (General Store cleanup): the Settings store-logo
              // uploader uses this same route — a settings editor without
              // product permissions must be able to upload a logo.
              "settings",
           ]);
   if (gate instanceof NextResponse) return gate;

   let formData: FormData;
   try {
      formData = await request.formData();
   } catch {
      return NextResponse.json(
         { error: "Expected a multipart/form-data upload." },
         { status: 400 },
      );
   }

   const file = formData.get("file");
   if (!file || typeof file === "string") {
      return NextResponse.json(
         { error: "No file was provided (form field: \"file\")." },
         { status: 400 },
      );
   }

   const ext = EXT_BY_MIME[file.type];
   if (!ext) {
      return NextResponse.json(
         {
            error: `Unsupported image type "${file.type || "unknown"}". Allowed: PNG, JPG, WebP, GIF, AVIF.`,
         },
         { status: 400 },
      );
   }
   if (file.size === 0) {
      return NextResponse.json(
         { error: "The uploaded file is empty." },
         { status: 400 },
      );
   }
   if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
         { error: "Image is too large — the limit is 5 MB." },
         { status: 400 },
      );
   }

   const buffer = Buffer.from(await file.arrayBuffer());
   // Follow-up round: enforce the cap on the ACTUAL buffer length
   // (the declared size checked above is client-supplied) and
   // require the payload's magic bytes to match the declared type.
   if (buffer.length > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
         { error: "Image is too large — the limit is 5 MB." },
         { status: 400 },
      );
   }
   if (sniffImageType(buffer) !== file.type) {
      return NextResponse.json(
         { error: "File content does not match its declared image type." },
         { status: 400 },
      );
   }

   let stored: Awaited<ReturnType<typeof saveFile>>;
   try {
      stored = await saveFile(buffer, ext);
   } catch (error) {
      console.error("Upload failed:", error);
      return NextResponse.json(
         { error: "Could not save the uploaded file on the server." },
         { status: 500 },
      );
   }

   return NextResponse.json(
      {
         url: stored.url,
         filename: stored.filename,
         size: buffer.length,
         type: file.type,
      },
      { status: 201 },
   );
}
