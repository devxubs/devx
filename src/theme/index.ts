import { alpha, createTheme } from "@mui/material/styles";
import {
   buildCustomPrimary,
   isHexColor,
   resolveFontStack,
} from "@src/lib/appearance";
import typography from "./typography";
import { lightShadows, darkShadows } from "./shadow";
import darkPalette from "./darkPalette";
import lightPalette from "./lightPalette";

const buildPalette = (
   basePalette: any,
   mode: "light" | "dark",
   colorState: keyof typeof basePalette,
) => ({
   mode,
   primary: basePalette[colorState] ?? basePalette.primary,
   secondary:
      colorState === "secondary" ? basePalette.primary : basePalette.secondary,
   error: colorState === "error" ? basePalette.primary : basePalette.error,
   warning:
      colorState === "warning" ? basePalette.primary : basePalette.warning,
   info: colorState === "info" ? basePalette.primary : basePalette.info,
   success:
      colorState === "success" ? basePalette.primary : basePalette.success,
   grey: basePalette.grey,
   background: basePalette.background,
   text: basePalette.text,
});

export const buildAppTheme = (
   mode: "light" | "dark",
   colorState: keyof typeof lightPalette | string,
   fontKey?: string,
) => {
   // Cleanup Phase 3: a custom accent colour arrives as a hex
   // string instead of a preset key. It replaces ONLY the
   // primary ramp (status colours are never recoloured); the
   // preset keys keep their long-standing swap behaviour.
   const customHex = isHexColor(colorState) ? colorState : null;
   const palette = buildPalette(
      mode === "light" ? lightPalette : darkPalette,
      mode,
      (customHex ? "primary" : colorState) as keyof typeof lightPalette,
   );
   if (customHex) {
      (palette as any).primary = buildCustomPrimary(customHex);
   }
   return createTheme({
      palette,
      typography: {
         ...typography,
         fontFamily: resolveFontStack(fontKey),
      },
      shape: { borderRadius: 12 },
      shadows: mode === "light" ? lightShadows : darkShadows,
      components: {
         MuiTooltip: {
            styleOverrides: {
               tooltip: {
                  borderRadius: "6px",
               },
            },
         },
         MuiOutlinedInput: {
            styleOverrides: {
               root: {
                  paddingTop: "10px !important",
                  paddingBottom: "10px !important",
               },
               sizeSmall: {
                  input: {
                     paddingTop: "8px !important",
                     paddingBottom: "8px !important",
                  },
               },
            },
         },
         // Global border-radius standard (2026-12-01): every
         // surface defaults to borderRadius 1 in sx terms —
         // theme.shape.borderRadius (12px) — stated explicitly
         // here so the standard holds even where MUI's own
         // defaults differ. Local sx still wins where a design
         // sets its own radius.
         //
         // APPROVED EXCEPTIONS — do not "fix" these in a future
         // standardisation sweep:
         // 1. Appearance Layout/Presets panels keep radius 2.5
         //    (owner's reference screenshots, 2026-12-01).
         // 2. Settings fields keep the 8px design-layer standard
         //    (settingsDesign.ts, owner-approved 2026-11-28).
         // 3. Invoice template picker cards keep radius 2.5
         //    (owner-approved composition, Task 9).
         // 4. Circles and pills keep "50%", 999 and other
         //    intentional shape values (dots, avatars, badges,
         //    switch tracks).
         MuiCard: {
            styleOverrides: { root: { borderRadius: 12 } },
         },
         MuiPaper: {
            styleOverrides: { root: { borderRadius: 12 } },
         },
         MuiButton: {
            styleOverrides: { root: { borderRadius: 12 } },
         },
         MuiMenu: {
            styleOverrides: { paper: { borderRadius: 12 } },
         },
         MuiDialog: {
            styleOverrides: { paper: { borderRadius: 12 } },
         },
         MuiPopover: {
            styleOverrides: { paper: { borderRadius: 12 } },
         },
         MuiAutocomplete: {
            styleOverrides: { paper: { borderRadius: 12 } },
         },
         // MuiPaper: {
         //    styleOverrides: {
         //       root: {
         //          overflow: "visible",
         //          backdropFilter: "blur(20px)",
         //          backgroundColor: alpha(
         //             (mode === "light"
         //                ? lightPalette.background?.default
         //                : darkPalette.background?.default) || "",
         //             0.9,
         //          ),
         //          boxShadow:
         //             mode === "light" ? lightShadows[8] : darkShadows[8],
         //          backgroundImage: `
         //                              url("data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgdmlld0JveD0iMCAwIDEyMCAxMjAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIxMjAiIGhlaWdodD0iMTIwIiBmaWxsPSJ1cmwoI3BhaW50MF9yYWRpYWxfNDQ2NF81NTMzOCkiIGZpbGwtb3BhY2l0eT0iMC4xIi8+CjxkZWZzPgo8cmFkaWFsR3JhZGllbnQgaWQ9InBhaW50MF9yYWRpYWxfNDQ2NF81NTMzOCIgY3g9IjAiIGN5PSIwIiByPSIxIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgZ3JhZGllbnRUcmFuc2Zvcm09InRyYW5zbGF0ZSgxMjAgMS44MTgxMmUtMDUpIHJvdGF0ZSgtNDUpIHNjYWxlKDEyMy4yNSkiPgo8c3RvcCBzdG9wLWNvbG9yPSIjMDBCOEQ5Ii8+CjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzAwQjhEOSIgc3RvcC1vcGFjaXR5PSIwIi8+CjwvcmFkaWFsR3JhZGllbnQ+CjwvZGVmcz4KPC9zdmc+"),
         //                              url("data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgdmlld0JveD0iMCAwIDEyMCAxMjAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIxMjAiIGhlaWdodD0iMTIwIiBmaWxsPSJ1cmwoI3BhaW50MF9yYWRpYWxfNDQ2NF81NTMzNykiIGZpbGwtb3BhY2l0eT0iMC4xIi8+CjxkZWZzPgo8cmFkaWFsR3JhZGllbnQgaWQ9InBhaW50MF9yYWRpYWxfNDQ2NF81NTMzNyIgY3g9IjAiIGN5PSIwIiByPSIxIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgZ3JhZGllbnRUcmFuc2Zvcm09InRyYW5zbGF0ZSgwIDEyMCkgcm90YXRlKDEzNSkgc2NhbGUoMTIzLjI1KSI+CjxzdG9wIHN0b3AtY29sb3I9IiNGRjU2MzAiLz4KPHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjRkY1NjMwIiBzdG9wLW9wYWNpdHk9IjAiLz4KPC9yYWRpYWxHcmFkaWVudD4KPC9kZWZzPgo8L3N2Zz4=");`,
         //          backgroundRepeat: "no-repeat",
         //          backgroundSize: "50%, 50%",
         //          backgroundPosition: "right top, left bottom",
         //          padding: "4px",
         //          "& > ul.MuiList-root": {
         //             padding: "0px 0px",
         //          },
         //          "& > ul.MuiList-root > li.MuiButtonBase-root": {
         //             borderRadius: "6px",
         //             padding: "4px 8px",
         //             marginBottom: "4px",
         //             fontSize: "0.875rem",
         //             fontWeight: 600,
         //          },
         //       },
         //    },
         // },
      },
   });
};
