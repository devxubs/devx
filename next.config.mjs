/** @type {import('next').NextConfig} */

// Phase E4: Content-Security-Policy in REPORT-ONLY mode. The
// policy below is built from an audit of what the app actually
// loads (2026-12-05), not from a template:
//
//  - script-src 'unsafe-inline': Next.js App Router injects
//    inline bootstrap/RSC scripts on every page. Removing this
//    requires per-request nonces wired through middleware AND
//    the Emotion cache — a separate migration, to be evaluated
//    with the violation data this report-only phase collects.
//    'unsafe-eval' is added ONLY outside production (React dev
//    mode / HMR); production never gets it.
//  - style-src 'unsafe-inline': MUI v7 / Emotion injects
//    runtime <style> elements; same nonce caveat as scripts.
//  - img-src external hosts: the three listed hosts serve
//    demo/mock imagery still referenced by shipped UI code
//    (file-type icons from the R2 bucket in src/SvgIcon, mock
//    avatars in the Users page, mock product images in Order
//    QuickEdit/Table fallbacks). Self-hosting those assets and
//    dropping the hosts is the enforcement-phase cleanup.
//  - connect-src: the app itself is same-origin (polling chat —
//    no WebSocket anywhere in src). The Iconify hosts are
//    required because @iconify/react fetches icon data from the
//    Iconify API at runtime.
//  - No frame/object embedding is used anywhere in src, hence
//    frame-src 'none' / object-src 'none'. frame-ancestors
//    'self' matches the existing X-Frame-Options: SAMEORIGIN.
//
// HSTS is deliberately NOT set here: it is a host/TLS decision
// (see the production security document) — the app must not
// assert HTTPS policy for deployments whose TLS termination
// lives at a proxy this repo does not configure.
const isProd = process.env.NODE_ENV === "production";
const cspDirectives = [
   "default-src 'self'",
   `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
   "style-src 'self' 'unsafe-inline'",
   "img-src 'self' data: blob: https://pub-c5e31b5cdafb419fb247a8ac2e78df7a.r2.dev https://avatars.githubusercontent.com https://api-prod-minimal-v700.pages.dev",
   "font-src 'self' data:",
   "connect-src 'self' https://api.iconify.design https://api.unisvg.com https://api.simplesvg.com",
   "worker-src 'self' blob:",
   "frame-src 'none'",
   "frame-ancestors 'self'",
   "object-src 'none'",
   "base-uri 'self'",
   "form-action 'self'",
];

const nextConfig = {
   reactStrictMode: true,
   transpilePackages: [
      "@mui/x-data-grid",
      "@mui/x-data-grid-pro",
      "@mui/x-data-grid-premium",
   ],
   // P4-13: baseline security headers on every response.
   // Phase E4: CSP added in Report-Only mode (violations are
   // reported to the browser console, nothing is blocked yet);
   // HSTS remains a deployment/TLS decision for the host.
   async headers() {
      return [
         {
            source: "/:path*",
            headers: [
               { key: "X-Content-Type-Options", value: "nosniff" },
               {
                  key: "Referrer-Policy",
                  value: "strict-origin-when-cross-origin",
               },
               { key: "X-Frame-Options", value: "SAMEORIGIN" },
               {
                  key: "Content-Security-Policy-Report-Only",
                  value: cspDirectives.join("; "),
               },
            ],
         },
      ];
   },
};

export default nextConfig;
