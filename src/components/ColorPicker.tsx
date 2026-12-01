"use client";

import React from "react";
import { Box } from "@mui/material";

// Shared colour picker (global UI standardisation, 2026-12-01).
//
// This is the ONE colour-selection component for the whole
// app — the audit found no shared picker, only two scattered
// native inputs (Appearance custom accent, invoice template
// accent). Both now render through here, and any future colour
// field must too. Do not add another native colour input or a
// colour-picker library elsewhere.
//
// API: `value` is a hex colour string ("#RRGGBB"); `onChange`
// receives the picked hex string. Two shapes preserve the two
// established looks: "box" (44×32 swatch box, radius 1 — the
// global radius standard) and "round" (40×40 colour well, the
// invoice builder's companion to AccentSwatches). The native
// input inside is a form control, so a disabled fieldset (e.g.
// the Settings read-only state) disables it automatically.
type ColorPickerProps = {
   value: string;
   onChange: (hex: string) => void;
   "aria-label"?: string;
   shape?: "box" | "round";
   disabled?: boolean;
};

export default function ColorPicker({
   value,
   onChange,
   shape = "box",
   disabled,
   ...rest
}: ColorPickerProps) {
   const round = shape === "round";
   return (
      <Box
         component="input"
         type="color"
         aria-label={rest["aria-label"]}
         value={value}
         disabled={disabled}
         onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            onChange(e.target.value)
         }
         sx={{
            width: round ? 40 : 44,
            height: round ? 40 : 32,
            p: 0,
            border: "1px solid",
            borderColor: "divider",
            borderRadius: round ? "50%" : 1,
            bgcolor: "transparent",
            cursor: "pointer",
            overflow: "hidden",
            flexShrink: 0,
         }}
      />
   );
}
