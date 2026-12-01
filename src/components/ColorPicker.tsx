import { useState, useRef, useEffect, useLayoutEffect, useId } from "react";
import type { CSSProperties } from "react";
import ColorPicker from "./ColorPicker.jsx";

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
   disabled?: boolean;
}

const POPOVER_HEIGHT = 380;

export default function ColorPickerButton({
   value,
   defaultValue = "#3b82f6",
   onChange,
   label,
   name,
   presets,
   disabled = false,
}: ColorPickerButtonProps) {
   const [internal, setInternal] = useState<string>(defaultValue);
   const color = value ?? internal;

   const [open, setOpen] = useState<boolean>(false);
   const [flip, setFlip] = useState<boolean>(false);
   const rootRef = useRef<HTMLDivElement>(null);
   const triggerRef = useRef<HTMLButtonElement>(null);
   const popoverId = useId();

   const handleChange = (hex: string): void => {
      setInternal(hex);
      onChange?.(hex);
   };

   // open upwards if there is no room below
   useLayoutEffect(() => {
      if (!open || !triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      setFlip(
         window.innerHeight - r.bottom < POPOVER_HEIGHT &&
            r.top > POPOVER_HEIGHT,
      );
   }, [open]);

   // close on outside click or Escape
   useEffect(() => {
      if (!open) return;
      const onDown = (e: PointerEvent): void => {
         if (rootRef.current && !rootRef.current.contains(e.target as Node))
            setOpen(false);
      };
      const onKey = (e: KeyboardEvent): void => {
         if (e.key === "Escape") {
            setOpen(false);
            triggerRef.current?.focus();
         }
      };
      document.addEventListener("pointerdown", onDown);
      document.addEventListener("keydown", onKey);
      return () => {
         document.removeEventListener("pointerdown", onDown);
         document.removeEventListener("keydown", onKey);
      };
   }, [open]);

   return (
      <div ref={rootRef} style={styles.root}>
         <button
            ref={triggerRef}
            type="button"
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? popoverId : undefined}
            onClick={() => setOpen((o) => !o)}
            style={{
               ...styles.trigger,
               opacity: disabled ? 0.5 : 1,
               cursor: disabled ? "not-allowed" : "pointer",
            }}
         >
            <span
               style={{ ...styles.swatch, background: color }}
               aria-hidden="true"
            />
            {label && <span style={styles.label}>{label}</span>}
            <span style={styles.hex}>{color}</span>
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
         </button>

         {name && <input type="hidden" name={name} value={color} />}

         {open && (
            <div
               id={popoverId}
               role="dialog"
               aria-label={label ? `${label} color picker` : "Color picker"}
               style={{
                  ...styles.popover,
                  ...(flip
                     ? { bottom: "calc(100% + 8px)" }
                     : { top: "calc(100% + 8px)" }),
               }}
            >
               <ColorPicker
                  value={color}
                  onChange={handleChange}
                  presets={presets}
               />
            </div>
         )}
      </div>
   );
}

const styles: Record<string, CSSProperties> = {
   root: { position: "relative", display: "inline-block" },
   trigger: {
      display: "inline-flex",
      alignItems: "center",
      gap: 8,
      padding: "7px 10px",
      fontSize: 14,
      borderRadius: 8,
      border: "1px solid #d1d5db",
      background: "#fff",
      color: "#111827",
      fontFamily: "system-ui, sans-serif",
   },
   swatch: {
      width: 20,
      height: 20,
      borderRadius: 5,
      border: "1px solid rgba(0,0,0,.2)",
      flexShrink: 0,
   },
   label: { fontWeight: 500 },
   hex: {
      fontFamily: "ui-monospace, monospace",
      fontSize: 13,
      color: "#6b7280",
   },
   popover: { position: "absolute", left: 0, zIndex: 50 },
};
