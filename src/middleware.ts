import { NextRequest, NextResponse } from "next/server";
import { verifyHs256Jwt } from "./lib/jwtEdge";
import {
   configuredCanonicalOrigin,
   evaluateOrigin,
   isMutatingMethod,
} from "./lib/originGuard";

export async function middleware(request: NextRequest) {
   const { pathname } = request.nextUrl;

   // Phase E3 (L5): CSRF backstop — validate Origin/Referer on
   // every state-mutating API request before it reaches the
   // route. API routes keep doing their own authentication and
   // authorization exactly as before; this layer only rejects
   // cross-origin browser mutations. See src/lib/originGuard.ts
   // for the rules and the (deliberately empty) exemption list.
   if (pathname.startsWith("/api/") && isMutatingMethod(request.method)) {
      // The request's own origin, derived both ways (see
      // originGuard.ts): nextUrl's origin, and the Host header
      // the request was addressed to — Next normalizes some
      // hosts in nextUrl (127.0.0.1 → "localhost") while the
      // browser's Origin names the host it actually addressed.
      const host = request.headers.get("host");
      const proto =
         request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
         request.nextUrl.protocol.replace(":", "");
      const hostOrigin = host ? `${proto}://${host}` : null;
      const requestOrigins = Array.from(
         new Set([request.nextUrl.origin, ...(hostOrigin ? [hostOrigin] : [])]),
      );
      const verdict = evaluateOrigin({
         origin: request.headers.get("origin"),
         referer: request.headers.get("referer"),
         requestOrigins,
         canonicalOrigin: configuredCanonicalOrigin(),
      });
      if (!verdict.ok) {
         return NextResponse.json(
            { error: "Cross-origin request rejected" },
            { status: 403 },
         );
      }
      return NextResponse.next();
   }

   const token = request.cookies.get("devx_token")?.value;

   // SEC-04 (B3, audit S-2 / P1-10): verify the cookie token's HS256
   // signature + expiry at the edge (Web Crypto, src/lib/jwtEdge.ts)
   // instead of trusting cookie presence alone. Two modes:
   //  - JWT_SECRET configured (always true in production, where
   //    auth.ts refuses to run without it): the token must verify;
   //    an invalid, malformed or expired token is treated exactly
   //    like a missing cookie below.
   //  - JWT_SECRET unset (development only): auth.ts signs with an
   //    ephemeral per-process secret that this Edge runtime cannot
   //    reproduce, so verification is impossible here and the check
   //    falls back to cookie presence. API routes still verify every
   //    token against the real secret + database on each request,
   //    so this fallback weakens only the page-shell redirect, never
   //    data access.
   let isAuthenticated = Boolean(token);
   const secret = process.env.JWT_SECRET;
   if (token && secret) {
      isAuthenticated = await verifyHs256Jwt(token, secret);
   }

   const isAdminRoute = pathname.startsWith("/admin");
   const isAuthRoute = pathname.startsWith("/auth");

   // Redirect unauthenticated access from admin to login
   if (isAdminRoute && !isAuthenticated) {
      const loginUrl = new URL("/auth", request.url);
      loginUrl.searchParams.set("from", pathname);
      return NextResponse.redirect(loginUrl);
   }

   // Redirect authenticated users away from auth page to admin dashboard
   if (isAuthRoute && isAuthenticated) {
      return NextResponse.redirect(new URL("/admin/dashboard", request.url));
   }

   return NextResponse.next();
}

export const config = {
   matcher: [
      /*
       * Match: admin and auth pages (token gate) plus api routes
       * (Phase E3: mutating requests get the Origin check at the
       * top of the middleware; GET/HEAD API requests pass
       * straight through). Excludes _next/static, _next/image,
       * favicon.ico, images and demo assets.
       */
      "/admin/:path*",
      "/auth/:path*",
      "/api/:path*",
   ],
};
