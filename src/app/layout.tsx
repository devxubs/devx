// src/app/layout.tsx
import * as React from "react";
import { AppRouterCacheProvider } from "@mui/material-nextjs/v15-appRouter";
import InitColorSchemeScript from "@mui/material/InitColorSchemeScript";
import ThemeProviderClient from "@src/theme/ThemeProviderClient";
import localFont from "next/font/local";
import "./globals.css";

export const metadata = {
   title: "DevX POS",
   description: "Point of Sale & Business Management System",
};

const fontInter = localFont({
   src: [
      {
         path: "./fonts/Inter-Regular.ttf",
         weight: "400",
         style: "normal",
      },
      {
         path: "./fonts/Inter-Medium.ttf",
         weight: "500",
         style: "normal",
      },
      {
         path: "./fonts/Inter-SemiBold.ttf",
         weight: "600",
         style: "normal",
      },
      {
         path: "./fonts/Inter-Bold.ttf",
         weight: "700",
         style: "normal",
      },
   ],
   variable: "--font-inter",
   display: "swap",
});

// Additional bundled families for the Appearance font picker
// (Appearance refinement, 2026-12-01). All are served locally
// through next/font/local — the same mechanism as Inter — so
// every option in FONT_OPTIONS actually loads and renders,
// online or off. Public Sans / Plus Jakarta Sans / Manrope
// ship as single variable-weight files; Hind Siliguri (the
// Bengali First family) ships as static weights.
const fontPublicSans = localFont({
   src: "./fonts/PublicSans[wght].ttf",
   variable: "--font-public-sans",
   weight: "100 900",
   display: "swap",
});

const fontJakarta = localFont({
   src: "./fonts/PlusJakartaSans[wght].ttf",
   variable: "--font-jakarta",
   weight: "200 800",
   display: "swap",
});

const fontManrope = localFont({
   src: "./fonts/Manrope[wght].ttf",
   variable: "--font-manrope",
   weight: "200 800",
   display: "swap",
});

const fontHindSiliguri = localFont({
   src: [
      {
         path: "./fonts/HindSiliguri-Regular.ttf",
         weight: "400",
         style: "normal",
      },
      {
         path: "./fonts/HindSiliguri-Medium.ttf",
         weight: "500",
         style: "normal",
      },
      {
         path: "./fonts/HindSiliguri-SemiBold.ttf",
         weight: "600",
         style: "normal",
      },
      {
         path: "./fonts/HindSiliguri-Bold.ttf",
         weight: "700",
         style: "normal",
      },
   ],
   variable: "--font-hind-siliguri",
   display: "swap",
});

export default function RootLayout({
   children,
}: {
   children: React.ReactNode;
}) {
   return (
      <html
         lang="en"
         suppressHydrationWarning
         className={`${fontInter.variable} ${fontPublicSans.variable} ${fontJakarta.variable} ${fontManrope.variable} ${fontHindSiliguri.variable} ${fontInter.className}`}
      >
         <body suppressHydrationWarning className={fontInter.className}>
            <InitColorSchemeScript attribute="class" />
            <AppRouterCacheProvider options={{ enableCssLayer: true }}>
               <ThemeProviderClient>{children}</ThemeProviderClient>
            </AppRouterCacheProvider>
         </body>
      </html>
   );
}
