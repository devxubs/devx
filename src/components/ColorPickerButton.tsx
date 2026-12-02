import { useState, useId } from "react";
import type { MouseEvent } from "react";
import Button from "@mui/material/Button";
import Popover from "@mui/material/Popover";
import Box from "@mui/material/Box";
import ColorPicker from "./ColorPicker";
import type { Variant } from "./ColorPicker";

export interface ColorPickerButtonProps {
   /** Controlled value (hex). Omit to let the component manage its own state. */
   value?: string;
   /** Initial value when uncontrolled */
   defaultValue?: string;
   onChange?: (hex: string) => void;
   /** Text shown on the button, e.g. "Background" */
   label?: string;
   /** If set, a hidden input is rendered so the value submits with a <form> */
   name?: string;
   presets?: string[];
   /** Which picker design to show in the popover (default "sketch") */
   variant?: Variant;
   disabled?: boolean;
}

export default function ColorPickerButton({
   value,
   defaultValue = "#3b82f6",
   onChange,
   label,
   name,
   presets,
   variant = "sketch",
   disabled = false,
}: ColorPickerButtonProps) {
   const [internal, setInternal] = useState<string>(defaultValue);
   const color = value ?? internal;
   const [anchor, setAnchor] = useState<HTMLElement | null>(null);
   const open = Boolean(anchor);
   const id = useId();

   const handleChange = (hex: string): void => {
      setInternal(hex);
      onChange?.(hex);
   };

   return (
      <>
         <Button
            variant="outlined"
            color="inherit"
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={(e: MouseEvent<HTMLElement>) => setAnchor(e.currentTarget)}
            startIcon={
               <Box
                  component="span"
                  sx={{
                     width: 20,
                     height: 20,
                     borderRadius: "5px",
                     border: 1,
                     borderColor: "divider",
                     bgcolor: color,
                  }}
               />
            }
            endIcon={
               <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                  style={{
                     transform: open ? "rotate(180deg)" : "none",
                     transition: "transform .15s",
                  }}
               >
                  <path
                     d="M2 4.5l4 4 4-4"
                     fill="none"
                     stroke="currentColor"
                     strokeWidth="1.5"
                     strokeLinecap="round"
                     strokeLinejoin="round"
                  />
               </svg>
            }
            sx={{ textTransform: "none" }}
         >
            {label && (
               <Box component="span" sx={{ fontWeight: 500, mr: 1 }}>
                  {label}
               </Box>
            )}
            <Box
               component="span"
               sx={{
                  fontFamily: "ui-monospace, monospace",
                  fontSize: 13,
                  color: "text.secondary",
               }}
            >
               {color}
            </Box>
         </Button>

         {name && <input type="hidden" name={name} value={color} />}

         <Popover
            id={id}
            open={open}
            anchorEl={anchor}
            onClose={() => setAnchor(null)}
            anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
            transformOrigin={{ vertical: "top", horizontal: "left" }}
            slotProps={{
               paper: {
                  sx: {
                     mt: 1,
                     background: "none",
                     boxShadow: "none",
                     overflow: "visible",
                  },
               },
            }}
         >
            <ColorPicker
               variant={variant}
               value={color}
               onChange={handleChange}
               presets={presets}
               onAccept={() => setAnchor(null)}
               onCancel={() => setAnchor(null)}
            />
         </Popover>
      </>
   );
}
