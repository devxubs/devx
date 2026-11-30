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
} from "@mui/material";
import { alpha, lighten } from "@mui/material/styles";
import Icon from "@src/components/Icon";
import CustomAutocomplete from "@src/components/Autocomplete";
import { SETTINGS_FIELD_MAX_WIDTH } from "./SettingsField";
import useGlobalState from "@src/handler/globalState";
import {
   APPEARANCE_DEFAULTS,
   APPEARANCE_STORAGE_KEY,
   COLOR_PRESETS,
   FONT_OPTIONS,
   customColorTextWarning,
   isHexColor,
   resolveFontStack,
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
// Redesign (GitHub-style layout): Light/Dark theme preview
// cards (a saved "system" preference is preserved and shown
// as "Active · System" on the resolved card — there is no
// System card here; the drawer still offers it), a Color
// Presets tile grid with a Custom Color row, a Font
// autocomplete, Layout option cards for the store's
// layoutFull key, and the live preview. Sections GitHub has
// that DevX does not (contrast modes, emoji skin tone, tab
// size, markdown editor font) were NOT fabricated — this app
// has no such engines, and dead switches are worse than none.
export default function AppearanceTab(_props: AppearanceTabProps) {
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
               height: "100%",
               borderRadius: 2,
               cursor: "pointer",
               borderColor: active ? "primary.main" : "divider",
               transition: "border-color 200ms ease",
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
                     <Chip label={viaSystem ? "Active · System" : "Active"} size="small" color="primary" sx={{ fontWeight: 700, height: 22, fontSize: 11 }} />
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

   // A preset tile in the style of the reference: a compact
   // rounded tile holding a two-tone palette chip (solid main
   // colour + lighter shade with two lines) and the name.
   // Selected = 1px accent border + subtle accent-tinted bg.
   const presetTile = (
      key: string,
      name: string,
      main: string,
      selected: boolean,
      onPick: () => void,
   ) => (
      <ButtonBase
         key={key}
         aria-label={`${name} color preset`}
         onClick={onPick}
         sx={{
            width: 78,
            borderRadius: 2,
            border: "1px solid",
            borderColor: selected ? "primary.main" : "divider",
            bgcolor: selected ? alpha(activeAccent, 0.1) : "transparent",
            p: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 0.75,
            transition: "border-color 160ms ease, background-color 160ms ease",
         }}
      >
         <Box
            aria-hidden
            sx={{
               display: "flex",
               width: 36,
               height: 24,
               borderRadius: 1,
               overflow: "hidden",
               border: "1px solid",
               borderColor: "divider",
            }}
         >
            <Box sx={{ width: "42%", bgcolor: main }} />
            <Box
               sx={{
                  flex: 1,
                  bgcolor: lighten(main, 0.35),
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "center",
                  gap: "3px",
                  px: 0.5,
               }}
            >
               <Box sx={{ height: 2.5, borderRadius: 1, bgcolor: "rgba(255,255,255,0.85)" }} />
               <Box sx={{ height: 2.5, borderRadius: 1, bgcolor: "rgba(255,255,255,0.55)", width: "70%" }} />
            </Box>
         </Box>
         <Typography
            variant="caption"
            fontSize={10.5}
            fontWeight={selected ? 700 : 500}
            color={selected ? "text.primary" : "text.secondary"}
            sx={{ lineHeight: 1.1 }}
         >
            {name}
         </Typography>
      </ButtonBase>
   );

   // A layout option card with a miniature workspace sketch:
   // a sidebar dot/lines at the left and a content block that
   // either spans the frame (Full Width) or sits centred with
   // margins (Boxed), following the reference illustration.
   const layoutCard = (boxed: boolean) => {
      const selected = layoutFull === !boxed;
      return (
         <Card
            key={boxed ? "boxed" : "full"}
            variant="outlined"
            onClick={() => writeAppearance({ layoutFull: !boxed })}
            sx={{
               width: 168,
               borderRadius: 2,
               cursor: "pointer",
               borderColor: selected ? "primary.main" : "divider",
               bgcolor: selected ? alpha(activeAccent, 0.08) : "background.paper",
               transition: "border-color 200ms ease, background-color 200ms ease",
            }}
         >
            <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
               <Box
                  aria-hidden
                  sx={{
                     height: 58,
                     borderRadius: 1.5,
                     border: "1px solid",
                     borderColor: "divider",
                     bgcolor: "background.default",
                     display: "flex",
                     gap: 0.75,
                     p: 0.75,
                  }}
               >
                  <Box sx={{ width: 15, display: "flex", flexDirection: "column", gap: 0.5, pt: 0.25, flexShrink: 0 }}>
                     <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: activeAccent }} />
                     <Box sx={{ height: 4, borderRadius: 1, bgcolor: "#919EAB", opacity: 0.75 }} />
                     <Box sx={{ height: 4, borderRadius: 1, bgcolor: "#919EAB", opacity: 0.45, width: "70%" }} />
                  </Box>
                  <Box sx={{ flex: 1, display: "flex", justifyContent: boxed ? "center" : "stretch" }}>
                     <Box sx={{ width: boxed ? "60%" : "100%", borderRadius: 1, bgcolor: alpha(activeAccent, boxed ? 0.18 : 0.32) }} />
                  </Box>
               </Box>
               <Typography variant="subtitle2" fontWeight={selected ? 700 : 600} textAlign="center" mt={1}>
                  {boxed ? "Boxed" : "Full Width"}
               </Typography>
            </CardContent>
         </Card>
      );
   };

   return (
      <Stack spacing={3}>
         {/* No page header inside the tab: the Settings layout
             already renders the "Appearance & Theme" heading
             above the tab content, so a second one here would
             duplicate it. */}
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
            {/* No System card: a saved "system" preference is
                preserved as-is (the resolved card is badged
                "Active · System" and nothing rewrites the
                stored value unless a card is clicked). System
                remains selectable in the header drawer. */}
         </Box>

         <Divider />

         {/* Color presets */}
         <Box>
            <Typography variant="subtitle1" fontWeight={700}>
               Color Presets
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={0.25} mb={1.5}>
               The primary colour used across buttons, links and highlights on this device.
            </Typography>
            <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 2 }}>
               <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
                  {COLOR_PRESETS.map((preset) =>
                     presetTile(
                        preset.key,
                        preset.name,
                        preset.main,
                        !isCustomColor && colorValue === preset.key,
                        () => writeAppearance({ color: preset.key }),
                     ),
                  )}
                  {presetTile(
                     "neutral",
                     "Neutral",
                     NEUTRAL_ACCENT_HEX,
                     isNeutral,
                     () => writeAppearance({ color: NEUTRAL_ACCENT_HEX }),
                  )}
               </Stack>
            </Box>
            <Typography variant="body2" fontSize={13} fontWeight={600} color="textSecondary" display="block" mt={2} mb={0.75}>
               Custom Color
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

         {/* Font — shared CustomAutocomplete (the three cards
             were replaced in the refinement pass). The selected
             font's note and a live preview line keep the
             information the cards carried. */}
         <Box>
            <Typography variant="subtitle1" fontWeight={700} mb={1}>
               Font
            </Typography>
            <Box sx={{ maxWidth: SETTINGS_FIELD_MAX_WIDTH }}>
               <CustomAutocomplete
                  size="small"
                  options={FONT_OPTIONS}
                  value={FONT_OPTIONS.find((f) => f.key === fontKey) || FONT_OPTIONS[0]}
                  getOptionLabel={(option: any) => option.name}
                  isOptionEqualToValue={(option: any, value: any) => option.key === value.key}
                  onChange={(next: any) => {
                     if (next) writeAppearance({ font: next.key });
                  }}
               />
            </Box>
            <Typography
               variant="body2"
               sx={{ fontFamily: resolveFontStack(fontKey), mt: 1.25 }}
            >
               Point of Sale — পয়েন্ট অফ সেল 123
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" mt={0.5}>
               {(FONT_OPTIONS.find((f) => f.key === fontKey) || FONT_OPTIONS[0]).note}
            </Typography>
         </Box>

         <Divider />

         {/* Layout — visual selector for the store's layoutFull
             key (the header drawer edits the same key); clicking
             a card writes it immediately, like the drawer. */}
         <Box>
            <Typography variant="subtitle1" fontWeight={700} mb={1}>
               Layout
            </Typography>
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
               {layoutCard(false)}
               {layoutCard(true)}
            </Stack>
         </Box>

         {/* Live preview — the whole app has already re-themed;
             this card makes the current state explicit. */}
         <Box>
            <Typography variant="subtitle1" fontWeight={700} mb={1}>
               Preview
            </Typography>
            <Card variant="outlined" sx={{ borderRadius: 2 }}>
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
