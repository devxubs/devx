"use client";

import React, { useState } from "react";
import {
   Stack,
   Typography,
   Box,
   Card,
   CardContent,
   Button,
   ButtonBase,
   Chip,
   Divider,
   Grid,
   TextField,
   useMediaQuery,
   useTheme,
} from "@mui/material";
import Icon from "@src/components/Icon";
import AntSwitch from "@src/components/CustomSwitch";
import useGlobalState from "@src/handler/globalState";
import {
   APPEARANCE_DEFAULTS,
   APPEARANCE_STORAGE_KEY,
   COLOR_PRESETS,
   FONT_OPTIONS,
   customColorTextWarning,
   isHexColor,
} from "@src/lib/appearance";

interface AppearanceTabProps {
   values: any;
   onChange: (field: string, value: any) => void;
   onConfigChange: (key: string, value: any) => void;
}

/** The app's grey 600 — offered as a monochrome/neutral accent.
 * It is applied through the existing custom-colour path (the
 * theme builder turns any hex into a full primary ramp), so it
 * behaves exactly like a colour picked in the custom picker. */
const NEUTRAL_ACCENT_HEX = "#637381";

/**
 * A miniature, fixed-palette sketch of the DevX workspace used
 * inside the theme cards. It is deliberately NOT rendered with
 * the live theme: the Light card must look light while the app
 * is in dark mode and vice versa. Only the accent follows the
 * live selection, so changing colour updates both previews.
 */
function ThemePreviewMock({ dark, accent }: { dark: boolean; accent: string }) {
   const p = dark
      ? { bg: "#141A21", paper: "#1C252E", line: "rgba(255,255,255,0.10)", text: "#F4F6F8", sub: "#919EAB" }
      : { bg: "#F4F6F8", paper: "#FFFFFF", line: "#DFE3E8", text: "#1C252E", sub: "#919EAB" };
   const bar = (w: string, c: string, h = 5) => (
      <Box sx={{ width: w, height: h, borderRadius: 1, bgcolor: c }} />
   );
   return (
      <Box
         aria-hidden
         sx={{
            borderRadius: 1.5,
            border: "1px solid",
            borderColor: p.line,
            bgcolor: p.bg,
            overflow: "hidden",
            height: 132,
            display: "flex",
            flexDirection: "column",
         }}
      >
         {/* window chrome / top bar */}
         <Box sx={{ bgcolor: p.paper, borderBottom: `1px solid ${p.line}`, px: 1.25, py: 0.75, display: "flex", alignItems: "center", gap: 1 }}>
            <Stack direction="row" spacing={0.5}>
               {["#FF5630", "#FFA800", "#00A76F"].map((c) => (
                  <Box key={c} sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: c }} />
               ))}
            </Stack>
            <Box sx={{ flex: 1, height: 12, borderRadius: 1, border: `1px solid ${p.line}`, maxWidth: 110 }} />
            <Box sx={{ width: 16, height: 16, borderRadius: "50%", bgcolor: accent }} />
         </Box>
         <Box sx={{ flex: 1, display: "flex", minHeight: 0 }}>
            {/* sidebar */}
            <Box sx={{ width: "27%", bgcolor: p.paper, borderRight: `1px solid ${p.line}`, p: 1, display: "flex", flexDirection: "column", gap: 0.75 }}>
               <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, bgcolor: accent, borderRadius: 1, px: 0.75, py: 0.5 }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: "#FFFFFF" }} />
                  {bar("55%", "rgba(255,255,255,0.85)", 4)}
               </Box>
               {bar("80%", p.sub)}
               {bar("65%", p.sub)}
               {bar("72%", p.sub)}
            </Box>
            {/* main */}
            <Box sx={{ flex: 1, p: 1.25, display: "flex", flexDirection: "column", gap: 1 }}>
               <Stack direction="row" spacing={1}>
                  {[0, 1, 2].map((i) => (
                     <Box key={i} sx={{ flex: 1, bgcolor: p.paper, border: `1px solid ${p.line}`, borderRadius: 1, p: 0.75, display: "flex", flexDirection: "column", gap: 0.5 }}>
                        {bar("60%", p.sub, 4)}
                        {bar("85%", p.text, 6)}
                     </Box>
                  ))}
               </Stack>
               {bar("92%", p.sub, 4)}
               {bar("78%", p.sub, 4)}
               <Box sx={{ mt: "auto", alignSelf: "flex-start", bgcolor: accent, color: "#FFF", borderRadius: 1, px: 1.25, py: 0.5 }}>
                  <Typography sx={{ fontSize: 8.5, fontWeight: 700, lineHeight: 1, color: "#FFF" }}>New Sale</Typography>
               </Box>
            </Box>
         </Box>
      </Box>
   );
}

// Cleanup Phase 3: this tab is a full appearance editor —
// but of the SAME personal store the header appearance drawer
// uses (globalState + localStorage "customize", the Phase 2
// single source of truth), never a second store and never the
// business Settings form. Changes apply live across the whole
// app, persist on this device, and need no settings permission
// (the drawer's model). Because the tab renders inside the
// Settings read-only fieldset, staff without settings
// permission will see these controls disabled here — the
// header drawer remains their editor, exactly as before.
//
// Redesign (GitHub-style layout): page header, Light/Dark theme
// preview cards with a System row, circular accent swatches,
// then the existing Font cards, a Layout row for the store's
// layoutFull key, and the live preview. Sections GitHub has
// that DevX does not (contrast modes, emoji skin tone, tab
// size, markdown editor font) were NOT fabricated — this app
// has no such engines, and dead switches are worse than none.
export default function AppearanceTab(_props: AppearanceTabProps) {
   const theme = useTheme();
   const globalState = useGlobalState();
   const themeMode: string = globalState.get("theme") || APPEARANCE_DEFAULTS.theme;
   const colorValue: string = globalState.get("color") || APPEARANCE_DEFAULTS.color;
   const fontKey: string = globalState.get("font") || APPEARANCE_DEFAULTS.font;
   const layoutFull: boolean =
      (globalState.get("layoutFull") as boolean | undefined) ?? APPEARANCE_DEFAULTS.layoutFull;

   const systemDark = useMediaQuery("(prefers-color-scheme: dark)");
   const resolvedDark = themeMode === "dark" || (themeMode === "system" && systemDark);

   const [customHex, setCustomHex] = useState<string>(
      isHexColor(colorValue) ? colorValue : "#BE123C",
   );

   // The drawer's write pattern: update the live bucket AND the
   // persisted localStorage object (merged, so keys this tab
   // does not know about survive).
   const writeAppearance = (patch: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(patch)) {
         (globalState as any).set(key, value);
      }
      try {
         const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
         const stored = raw ? JSON.parse(raw) : {};
         localStorage.setItem(
            APPEARANCE_STORAGE_KEY,
            JSON.stringify({ ...stored, ...patch }),
         );
      } catch {
         // Storage unavailable (private mode) — the live bucket
         // still applied the change for this session.
      }
   };

   const openAppearanceDrawer = () => {
      window.dispatchEvent(new CustomEvent("devx:open-appearance"));
   };

   const isCustomColor = isHexColor(colorValue);
   const isNeutral = isCustomColor && colorValue.toUpperCase() === NEUTRAL_ACCENT_HEX;
   const textWarning = isCustomColor
      ? customColorTextWarning(colorValue)
      : null;

   // The accent the previews and swatch rings should show right
   // now: the custom hex, or the selected preset's main colour.
   const activeAccent = isCustomColor
      ? colorValue
      : COLOR_PRESETS.find((preset) => preset.key === colorValue)?.main || COLOR_PRESETS[0].main;

   const themeCard = (mode: "light" | "dark") => {
      const active = mode === "dark" ? resolvedDark : !resolvedDark;
      const viaSystem = themeMode === "system" && active;
      return (
         <Card
            variant="outlined"
            onClick={() => writeAppearance({ theme: mode })}
            sx={{
               borderRadius: 2,
               cursor: "pointer",
               borderWidth: active ? 2 : 1,
               borderColor: active ? "primary.main" : "divider",
               bgcolor: active ? "action.selected" : "background.paper",
               transition: "border-color 200ms ease, background-color 200ms ease",
            }}
         >
            <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
               <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
                  <Box
                     sx={{
                        width: 30,
                        height: 30,
                        borderRadius: 1,
                        bgcolor: "action.selected",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "text.secondary",
                     }}
                  >
                     <Icon icon={mode === "dark" ? "solar:moon-bold-duotone" : "solar:sun-bold-duotone"} size="small" />
                  </Box>
                  <Typography variant="subtitle2" fontWeight={700}>
                     {mode === "dark" ? "Dark Theme" : "Light Theme"}
                  </Typography>
                  <Box sx={{ flex: 1 }} />
                  {active && (
                     <Chip label={viaSystem ? "Active · System" : "Active"} size="small" color="primary" sx={{ fontWeight: 700 }} />
                  )}
               </Stack>
               <ThemePreviewMock dark={mode === "dark"} accent={activeAccent} />
               <Typography variant="caption" color="text.secondary" display="block" textAlign="center" mt={1}>
                  {mode === "dark" ? "Dark Preview" : "Light Preview"}
               </Typography>
            </CardContent>
         </Card>
      );
   };

   const swatch = (
      key: string,
      name: string,
      main: string,
      selected: boolean,
      onPick: () => void,
      customGradient = false,
   ) => (
      <Stack key={key} spacing={0.5} alignItems="center" sx={{ width: 52 }}>
         <ButtonBase
            aria-label={`${name} accent colour`}
            onClick={onPick}
            sx={{
               width: 40,
               height: 40,
               borderRadius: "50%",
               bgcolor: customGradient ? undefined : main,
               background: customGradient
                  ? "conic-gradient(#FF5630, #FFA800, #00A76F, #00B8D9, #8E33FF, #FF5630)"
                  : undefined,
               border: "1px solid",
               borderColor: "divider",
               boxShadow: selected
                  ? `0 0 0 2px ${theme.palette.background.paper}, 0 0 0 4.5px ${main}`
                  : "none",
               transition: "box-shadow 160ms ease",
            }}
         />
         <Typography
            variant="caption"
            fontSize={11}
            fontWeight={selected ? 700 : 500}
            color={selected ? "text.primary" : "text.secondary"}
            textAlign="center"
            sx={{ lineHeight: 1.2 }}
         >
            {name}
         </Typography>
      </Stack>
   );

   return (
      <Stack spacing={3}>
         {/* Page header */}
         <Box>
            <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={1.5}>
               <Stack direction="row" spacing={1.5} alignItems="center">
                  <Box
                     sx={{
                        width: 40,
                        height: 40,
                        borderRadius: 1.5,
                        bgcolor: "action.selected",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "primary.main",
                        flexShrink: 0,
                     }}
                  >
                     <Icon icon="solar:palette-bold" />
                  </Box>
                  <Box>
                     <Typography variant="h6" fontWeight={600}>
                        Appearance & Theme
                     </Typography>
                     <Typography variant="body2" color="text.secondary">
                        Customize the look and feel of your workspace.
                     </Typography>
                  </Box>
               </Stack>
               <Button variant="outlined" color="inherit" size="small" onClick={openAppearanceDrawer} sx={{ whiteSpace: "nowrap", flexShrink: 0 }}>
                  Open Drawer
               </Button>
            </Stack>
            <Divider sx={{ mt: 2 }} />
         </Box>

         {/* Theme preferences */}
         <Box>
            <Typography variant="subtitle1" fontWeight={700}>
               Theme Preferences
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={0.25} mb={1.5}>
               Personal to this device — the same preferences as the header appearance drawer. Changes apply immediately, everywhere.
            </Typography>
            <Grid container spacing={1.5}>
               <Grid size={{ xs: 12, md: 6 }}>{themeCard("light")}</Grid>
               <Grid size={{ xs: 12, md: 6 }}>{themeCard("dark")}</Grid>
            </Grid>
            <Card
               variant="outlined"
               onClick={() => writeAppearance({ theme: "system" })}
               sx={{
                  mt: 1.5,
                  borderRadius: 2,
                  cursor: "pointer",
                  borderWidth: themeMode === "system" ? 2 : 1,
                  borderColor: themeMode === "system" ? "primary.main" : "divider",
                  bgcolor: themeMode === "system" ? "action.selected" : "background.paper",
                  transition: "border-color 200ms ease, background-color 200ms ease",
               }}
            >
               <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
                  <Stack direction="row" alignItems="center" spacing={1.5}>
                     <Box
                        sx={{
                           width: 30,
                           height: 30,
                           borderRadius: 1,
                           bgcolor: "action.selected",
                           display: "flex",
                           alignItems: "center",
                           justifyContent: "center",
                           color: "text.secondary",
                           flexShrink: 0,
                        }}
                     >
                        <Stack direction="row" spacing={0.25} alignItems="center">
                           <Icon icon="solar:sun-bold-duotone" size="small" />
                           <Icon icon="solar:moon-bold-duotone" size="small" />
                        </Stack>
                     </Box>
                     <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="subtitle2" fontWeight={700}>
                           System
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block">
                           Follows the light/dark setting of your device and updates live when it changes. Currently showing {resolvedDark ? "Dark" : "Light"}.
                        </Typography>
                     </Box>
                     {themeMode === "system" && (
                        <Chip label="Active" size="small" color="primary" sx={{ fontWeight: 700 }} />
                     )}
                  </Stack>
               </CardContent>
            </Card>
         </Box>

         <Divider />

         {/* Accent colour */}
         <Box>
            <Typography variant="subtitle1" fontWeight={700}>
               Accent Colour
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={0.25} mb={1.5}>
               The primary colour used across buttons, links and highlights on this device.
            </Typography>
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
               {COLOR_PRESETS.map((preset) =>
                  swatch(
                     preset.key,
                     preset.name,
                     preset.main,
                     !isCustomColor && colorValue === preset.key,
                     () => writeAppearance({ color: preset.key }),
                  ),
               )}
               {swatch(
                  "neutral",
                  "Neutral",
                  NEUTRAL_ACCENT_HEX,
                  isNeutral,
                  () => writeAppearance({ color: NEUTRAL_ACCENT_HEX }),
               )}
               {swatch(
                  "custom",
                  "Custom",
                  isCustomColor && !isNeutral ? colorValue : "#BE123C",
                  isCustomColor && !isNeutral,
                  () => {
                     if (isHexColor(customHex)) writeAppearance({ color: customHex });
                  },
                  true,
               )}
            </Stack>
            <Typography variant="body2" fontSize={13} fontWeight={600} color="textSecondary" display="block" mt={2} mb={0.75}>
               Custom Colour (Hex)
            </Typography>
            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap">
               <Box
                  component="input"
                  type="color"
                  aria-label="Custom accent colour"
                  value={isHexColor(customHex) ? customHex : "#BE123C"}
                  onChange={(e: any) => setCustomHex(e.target.value)}
                  sx={{ width: 44, height: 32, p: 0, border: "1px solid", borderColor: "divider", borderRadius: 1, bgcolor: "transparent", cursor: "pointer" }}
               />
               <TextField
                  size="small"
                  value={customHex}
                  onChange={(e) => setCustomHex(e.target.value)}
                  placeholder="#BE123C"
                  sx={{ width: 130 }}
               />
               <Button
                  variant="contained"
                  size="small"
                  disabled={!isHexColor(customHex)}
                  onClick={() => writeAppearance({ color: customHex })}
               >
                  Apply Custom Colour
               </Button>
               {isCustomColor && (
                  <Typography variant="body2" color="text.secondary">
                     Active: {colorValue}
                  </Typography>
               )}
            </Stack>
            {textWarning && (
               <Typography variant="caption" color="warning.main" display="block" mt={0.75}>
                  {textWarning}
               </Typography>
            )}
            <Typography variant="caption" color="text.secondary" display="block" mt={0.75}>
               A custom colour changes the accent (primary) only — success, warning and error colours always stay standard.
            </Typography>
         </Box>

         <Divider />

         {/* Font */}
         <Box>
            <Typography variant="subtitle1" fontWeight={700} mb={1}>
               Font
            </Typography>
            <Grid container spacing={1.5}>
               {FONT_OPTIONS.map((font) => {
                  const selected = fontKey === font.key;
                  return (
                     <Grid size={{ xs: 12, md: 4 }} key={font.key}>
                        <Card
                           variant="outlined"
                           onClick={() => writeAppearance({ font: font.key })}
                           sx={{
                              borderRadius: 1.5,
                              cursor: "pointer",
                              borderWidth: selected ? 2 : 1,
                              borderColor: selected ? "primary.main" : "divider",
                              bgcolor: selected ? "action.selected" : "background.paper",
                           }}
                        >
                           <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
                              <Typography variant="subtitle2" fontWeight={700}>
                                 {font.name}
                              </Typography>
                              <Typography
                                 variant="body2"
                                 sx={{ fontFamily: font.stack, mt: 0.75 }}
                              >
                                 Point of Sale — পয়েন্ট অফ সেল 123
                              </Typography>
                              <Typography variant="caption" color="text.secondary" display="block" mt={0.75}>
                                 {font.note}
                              </Typography>
                           </CardContent>
                        </Card>
                     </Grid>
                  );
               })}
            </Grid>
         </Box>

         <Divider />

         {/* Layout — the store's layoutFull key, edited by the
             header drawer until now; same store, same write. */}
         <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 2 }}>
            <Stack direction="row" alignItems="center" spacing={2}>
               <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="subtitle2" fontWeight={700}>
                     Full-Width Layout
                  </Typography>
                  <Typography variant="caption" color="text.secondary" display="block" mt={0.25}>
                     Stretch the workspace to the full width of the screen. Turn off for a centered, boxed layout.
                  </Typography>
               </Box>
               <AntSwitch
                  checked={layoutFull}
                  onChange={(e) => writeAppearance({ layoutFull: e.target.checked })}
                  slotProps={{ input: { "aria-label": "Full-width layout" } }}
               />
            </Stack>
         </Box>

         {/* Live preview — the whole app has already re-themed;
             this card makes the current state explicit. */}
         <Box>
            <Typography variant="subtitle1" fontWeight={700} mb={1}>
               Preview
            </Typography>
            <Card variant="outlined" sx={{ borderRadius: 1.5 }}>
               <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
                  <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" gap={1}>
                     <Button variant="contained" size="small">Primary Action</Button>
                     <Button variant="outlined" size="small">Secondary</Button>
                     <Chip label="Accent chip" color="primary" size="small" />
                     <Typography variant="body2">
                        Body text — ইনভয়েস মোট ৳1,250.00
                     </Typography>
                  </Stack>
               </CardContent>
            </Card>
         </Box>
      </Stack>
   );
}
