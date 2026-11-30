import React from "react";
import { ButtonBase, Stack, Tooltip } from "@mui/material";

// Shared invoice accent presets + the circular swatch picker.
// Used by the Invoice & Printing tab (global accent + template
// builder) and by the template import modal, so every accent
// picker in Settings behaves identically. The stored value is
// always the preset hex itself.

export const accentColorPresets = [
   { name: "Teal", hex: "#0F766E" },
   { name: "Navy Corporate", hex: "#1E3A8A" },
   { name: "Dark Slate", hex: "#1E293B" },
   { name: "Emerald Green", hex: "#047857" },
   { name: "Ocean Sky", hex: "#0284C7" },
   { name: "Royal Purple", hex: "#7C3AED" },
   { name: "Amber Gold", hex: "#B45309" },
   { name: "Crimson Rose", hex: "#BE123C" },
   { name: "Monochrome Black", hex: "#000000" },
];

// Lighten (positive percent) or darken (negative) a #RRGGBB
// colour — used only to draw the two-tone swatches and accent
// shades; never stored.
export function shadeHex(hex: string, percent: number): string {
   const n = parseInt(hex.replace("#", ""), 16);
   if (Number.isNaN(n)) return hex;
   const t = percent < 0 ? 0 : 255;
   const p = Math.abs(percent) / 100;
   const mix = (c: number) => Math.round((t - c) * p) + c;
   const r = mix((n >> 16) & 0xff);
   const g = mix((n >> 8) & 0xff);
   const b = mix(n & 0xff);
   return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

// Circular accent swatches: each preset is a 40px two-tone
// circle — the accent hex split diagonally with a deeper shade
// of itself, the way the templates shade the accent in their
// headers and table bands. The selected swatch carries an
// outer ring offset from the circle.
export function AccentSwatches({
   value,
   onPick,
}: {
   value: string;
   onPick: (hex: string) => void;
}) {
   return (
      <Stack direction="row" spacing={1.25} flexWrap="wrap" gap={1.25} alignItems="center">
         {accentColorPresets.map((c) => {
            const selected = value === c.hex;
            const second =
               c.hex === "#000000" ? shadeHex(c.hex, 32) : shadeHex(c.hex, -30);
            return (
               <Tooltip key={c.hex} title={c.name} disableInteractive>
                  <ButtonBase
                     aria-label={c.name}
                     aria-pressed={selected}
                     onClick={() => onPick(c.hex)}
                     sx={{
                        width: 40,
                        height: 40,
                        borderRadius: "50%",
                        flexShrink: 0,
                        background: `linear-gradient(135deg, ${c.hex} 0 50%, ${second} 50% 100%)`,
                        border: "1px solid",
                        borderColor: "divider",
                        transition: "transform 0.15s ease, box-shadow 0.15s ease",
                        "&:hover": { transform: "scale(1.08)" },
                        boxShadow: (theme) =>
                           selected
                              ? `0 0 0 2px ${theme.palette.background.paper}, 0 0 0 5px ${theme.palette.primary.main}`
                              : "none",
                     }}
                  />
               </Tooltip>
            );
         })}
      </Stack>
   );
}

// Small helper so callers can show the preset name for a hex.
export function accentPresetName(hex: string): string {
   return accentColorPresets.find((c) => c.hex === hex)?.name || hex;
}
