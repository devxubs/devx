import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { getAuthContext, verifyPassword } from "@src/lib/auth";
import { prisma } from "@src/lib/prisma";
import { encryptTotpSecret } from "@src/lib/totpCrypto";
import { buildOtpauthUri, generateTotpSecret } from "@src/lib/totp";

/**
 * Phase E5: begin 2FA enrollment. Requires an active session AND
 * password re-authentication. Generates a fresh TOTP secret,
 * stores it ENCRYPTED with twoFactorEnabled still false — a
 * pending secret can never authenticate (login branches on the
 * flag only). The plaintext secret is returned exactly once,
 * inside this response (otpauth URI + QR + manual key), for the
 * owner to load into their authenticator app.
 */
export async function POST(request: NextRequest) {
   const ctx = await getAuthContext(request);
   if (!ctx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
   }

   const body = await request.json().catch(() => null);
   const currentPassword = body?.currentPassword;
   if (typeof currentPassword !== "string" || !currentPassword) {
      return NextResponse.json(
         { error: "Current password is required" },
         { status: 400 },
      );
   }

   const user = await prisma.user.findUnique({
      where: { id: ctx.session.id },
      select: { id: true, email: true, passwordHash: true, twoFactorEnabled: true },
   });
   if (!user || !user.passwordHash) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
   }
   if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      return NextResponse.json(
         { error: "Current password is incorrect" },
         { status: 400 },
      );
   }
   if (user.twoFactorEnabled) {
      return NextResponse.json(
         {
            error:
               "Two-factor authentication is already enabled. Disable it first to re-enroll.",
         },
         { status: 400 },
      );
   }

   const secret = generateTotpSecret();
   let encrypted: string;
   try {
      encrypted = encryptTotpSecret(secret);
   } catch {
      return NextResponse.json(
         { error: "Two-factor authentication is unavailable on this server" },
         { status: 500 },
      );
   }
   // A repeated setup simply replaces the pending secret; the
   // flag stays false until verify-setup succeeds.
   await prisma.user.update({
      where: { id: user.id },
      data: { totpSecret: encrypted },
   });

   const otpauthUri = buildOtpauthUri(secret, user.email);
   const qrDataUrl = await QRCode.toDataURL(otpauthUri, { margin: 1, width: 240 });
   return NextResponse.json({ otpauthUri, qrDataUrl, manualSetupKey: secret });
}
