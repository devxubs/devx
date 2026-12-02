import { useState, useRef, useEffect } from "react";
import type {
   CSSProperties,
   ReactElement,
   PointerEvent as RPE,
   KeyboardEvent as RKE,
} from "react";
import { useTheme, alpha } from "@mui/material/styles";
import Button from "@mui/material/Button";

/* Peer dependencies: react >=18, @mui/material >=5, @emotion/react, @emotion/styled.
   Colors, radius, font and shadow come from the nearest MUI ThemeProvider (light or dark). */

/* ================= types ================= */
export type Variant =
   | "sketch"
   | "photoshop"
   | "github"
   | "hue"
   | "alpha"
   | "block"
   | "twitter"
   | "circle"
   | "slider"
   | "compact"
   | "material"
   | "swatches";
export interface RGBA {
   r: number;
   g: number;
   b: number;
   a: number;
}
export interface HSVA {
   h: number;
   s: number;
   v: number;
   a: number;
}
export interface ColorValue {
   hex: string;
   rgb: RGBA;
   hsv: HSVA;
}
export interface ColorPickerProps {
   /** Which design to render (default "sketch") */
   variant?: Variant;
   /** Hex string: "#rrggbb", "#rgb" or "#rrggbbaa" */
   value?: string;
   /** Fires on every change. hex has 8 digits only when alpha < 1 */
   onChange?: (hex: string, color: ColorValue) => void;
   /** Override the preset colors (swatches variant: base colors, shades are generated) */
   presets?: string[];
   /** Photoshop variant: OK button */
   onAccept?: (hex: string) => void;
   /** Photoshop variant: Cancel button (also reverts to the initial color) */
   onCancel?: () => void;
}
interface ColorApi {
   hsv: HSVA;
   rgb: RGBA;
   hex: string;
   set: (c: HSVA) => void;
   setRgb: (p: Partial<RGBA>) => void;
   setHex: (s: string) => boolean;
}
interface VP {
   c: ColorApi;
   presets?: string[];
   initial: string;
   onAccept?: (hex: string) => void;
   onCancel?: () => void;
}

/* ================= color math ================= */
const clamp = (n: number, a: number, b: number): number =>
   Math.min(b, Math.max(a, n));
const hx = (n: number): string => Math.round(n).toString(16).padStart(2, "0");

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
   const f = (n: number): number => {
      const k = (n + h / 60) % 6;
      return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
   };
   return [f(5), f(3), f(1)].map((x) => Math.round(x * 255)) as [
      number,
      number,
      number,
   ];
}
function rgbToHsv(
   r: number,
   g: number,
   b: number,
): { h: number; s: number; v: number } {
   r /= 255;
   g /= 255;
   b /= 255;
   const max = Math.max(r, g, b),
      d = max - Math.min(r, g, b);
   let h = 0;
   if (d) {
      h =
         max === r
            ? ((g - b) / d) % 6
            : max === g
              ? (b - r) / d + 2
              : (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
   }
   return { h, s: max ? d / max : 0, v: max };
}
const hslToHsv = (h: number, s: number, l: number): HSVA => {
   const v = l + s * Math.min(l, 1 - l);
   return { h, s: v ? 2 * (1 - l / v) : 0, v, a: 1 };
};
const rgbOf = (c: HSVA): RGBA => {
   const [r, g, b] = hsvToRgb(c.h, c.s, c.v);
   return { r, g, b, a: c.a };
};
const toHex = (c: RGBA): string =>
   "#" + hx(c.r) + hx(c.g) + hx(c.b) + (c.a < 1 ? hx(c.a * 255) : "");

function parse(str: string): HSVA | null {
   let s = str.trim().replace("#", "");
   if (s.length === 3 || s.length === 4)
      s = s
         .split("")
         .map((ch) => ch + ch)
         .join("");
   if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return null;
   const n = [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
   return {
      ...rgbToHsv(n[0], n[1], n[2]),
      a: s.length === 8 ? parseInt(s.slice(6), 16) / 255 : 1,
   };
}
const rgbArr = (h: string): number[] =>
   [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number): string => {
   const A = rgbArr(a),
      B = rgbArr(b);
   return "#" + A.map((x, i) => hx(x + (B[i] - x) * t)).join("");
};
const shades = (b: string): string[] => [
   mix(b, "#000000", 0.3),
   mix(b, "#000000", 0.15),
   b,
   mix(b, "#ffffff", 0.3),
   mix(b, "#ffffff", 0.6),
];
const textOn = (hex: string): string => {
   const [r, g, b] = rgbArr(hex);
   return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#111" : "#fff";
};

const PALETTE = [
   "#f44336",
   "#e91e63",
   "#9c27b0",
   "#673ab7",
   "#3f51b5",
   "#2196f3",
   "#03a9f4",
   "#00bcd4",
   "#009688",
   "#4caf50",
   "#8bc34a",
   "#cddc39",
   "#ffeb3b",
   "#ffc107",
   "#ff9800",
   "#ff5722",
   "#795548",
   "#607d8b",
];
const SKETCH = [
   "#D0021B",
   "#F5A623",
   "#F8E71C",
   "#8B572A",
   "#7ED321",
   "#417505",
   "#BD10E0",
   "#9013FE",
   "#4A90E2",
   "#50E3C2",
   "#B8E986",
   "#000000",
   "#4A4A4A",
   "#9B9B9B",
   "#FFFFFF",
];
const GITHUB = [
   "#B80000",
   "#DB3E00",
   "#FCCB00",
   "#008B02",
   "#006B76",
   "#1273DE",
   "#004DCF",
   "#5300EB",
   "#EB9694",
   "#FAD0C3",
   "#FEF3BD",
   "#C1E1C5",
   "#BEDADC",
   "#C4DEF6",
   "#BED3F3",
   "#D4C4FB",
];
const BLOCK = [
   "#D9E3F0",
   "#F47373",
   "#697689",
   "#37D67A",
   "#2CCCE4",
   "#555555",
   "#dce775",
   "#ff8a65",
   "#ba68c8",
];
const TWITTER = [
   "#FF6900",
   "#FCB900",
   "#7BDCB5",
   "#00D084",
   "#8ED1FC",
   "#0693E3",
   "#ABB8C3",
   "#EB144C",
   "#F78DA7",
   "#9900EF",
];
const COMPACT = [
   "#4D4D4D",
   "#999999",
   "#FFFFFF",
   "#F44E3B",
   "#FE9200",
   "#FCDC00",
   "#DBDF00",
   "#A4DD00",
   "#68CCCA",
   "#73D8FF",
   "#AEA1FF",
   "#FDA1FF",
   "#333333",
   "#808080",
   "#cccccc",
   "#D33115",
   "#E27300",
   "#FCC400",
   "#B0BC00",
   "#68BC00",
   "#16A5A5",
   "#009CE0",
   "#7B64FF",
   "#FA28FF",
   "#000000",
   "#666666",
   "#B3B3B3",
   "#9F0500",
   "#C45100",
   "#FB9E00",
   "#808900",
   "#194D33",
   "#0C797D",
   "#0062B1",
   "#653294",
   "#AB149E",
];
const list = (p: string[] | undefined, d: string[]): string[] =>
   p && p.length ? p : d;

/* ================= state hook ================= */
function useColor(
   value: string | undefined,
   onChange: ColorPickerProps["onChange"],
): ColorApi {
   const [hsv, setHsv] = useState<HSVA>(
      () => (value ? parse(value) : null) ?? { h: 217, s: 0.76, v: 0.96, a: 1 },
   );
   const rgb = rgbOf(hsv);
   const hex = toHex(rgb);

   useEffect(() => {
      const p = value ? parse(value) : null;
      if (p && toHex(rgbOf(p)) !== hex) setHsv(p);
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [value]);

   const set = (next: HSVA): void => {
      setHsv(next);
      const r = rgbOf(next);
      onChange?.(toHex(r), { hex: toHex(r), rgb: r, hsv: next });
   };
   const setRgb = (p: Partial<RGBA>): void => {
      const n = { ...rgb, ...p };
      const q = rgbToHsv(n.r, n.g, n.b);
      set({ h: q.s ? q.h : hsv.h, s: q.s, v: q.v, a: clamp(n.a, 0, 1) });
   };
   const setHex = (s: string): boolean => {
      const p = parse(s);
      if (p) set(p);
      return !!p;
   };
   return { hsv, rgb, hex, set, setRgb, setHex };
}

/* ================= primitives ================= */
const CHECKER =
   "repeating-conic-gradient(var(--cp-ca) 0% 25%,var(--cp-cb) 0% 50%) 0 0/10px 10px";
const CARD: CSSProperties = {
   background: "var(--cp-paper)",
   color: "var(--cp-text)",
   borderRadius: "var(--cp-radius)",
   boxShadow: "0 0 0 1px var(--cp-divider), var(--cp-shadow)",
   fontFamily: "var(--cp-font)",
   fontSize: 11,
   boxSizing: "border-box",
};
const INPUT: CSSProperties = {
   width: "100%",
   boxSizing: "border-box",
   padding: 4,
   fontSize: 11,
   border: "none",
   borderRadius: 2,
   boxShadow: "inset 0 0 0 1px var(--cp-border)",
   textAlign: "center",
   color: "var(--cp-text)",
   background: "var(--cp-input)",
   minWidth: 0,
};
const row = (gap = 6, extra?: CSSProperties): CSSProperties => ({
   display: "flex",
   gap,
   alignItems: "center",
   ...extra,
});
const rgba = (c: ColorApi): string =>
   `rgba(${c.rgb.r},${c.rgb.g},${c.rgb.b},${c.rgb.a})`;

function useDrag(cb: (x: number, y: number) => void) {
   const ref = useRef<HTMLDivElement>(null);
   const go = (e: RPE<HTMLDivElement>): void => {
      if (!ref.current) return;
      const r = ref.current.getBoundingClientRect();
      cb(
         clamp((e.clientX - r.left) / r.width, 0, 1),
         clamp((e.clientY - r.top) / r.height, 0, 1),
      );
   };
   return {
      ref,
      onPointerDown: (e: RPE<HTMLDivElement>): void => {
         e.currentTarget.setPointerCapture(e.pointerId);
         go(e);
      },
      onPointerMove: (e: RPE<HTMLDivElement>): void => {
         if (e.buttons) go(e);
      },
   };
}
const kb =
   (fn: (dx: number, dy: number, big: boolean) => void) =>
   (e: RKE<HTMLDivElement>): void => {
      const m: Record<string, [number, number]> = {
         ArrowLeft: [-1, 0],
         ArrowRight: [1, 0],
         ArrowUp: [0, 1],
         ArrowDown: [0, -1],
      };
      const d = m[e.key];
      if (d) {
         e.preventDefault();
         fn(d[0], d[1], e.shiftKey);
      }
   };

const Thumb = ({ x, y, bg }: { x: number; y: number; bg?: string }) => (
   <div
      style={{
         position: "absolute",
         left: `${x * 100}%`,
         top: `${y * 100}%`,
         width: 14,
         height: 14,
         borderRadius: "50%",
         border: "2px solid #fff",
         boxShadow: "0 0 0 1px rgba(0,0,0,.4),0 1px 3px rgba(0,0,0,.4)",
         transform: "translate(-50%,-50%)",
         pointerEvents: "none",
         background: bg,
      }}
   />
);

function Area({ c, h = 150 }: { c: ColorApi; h?: number }) {
   const d = useDrag((x, y) => c.set({ ...c.hsv, s: x, v: 1 - y }));
   return (
      <div
         {...d}
         role="slider"
         aria-label="Saturation and brightness"
         tabIndex={0}
         onKeyDown={kb((dx, dy, big) =>
            c.set({
               ...c.hsv,
               s: clamp(c.hsv.s + dx * (big ? 0.1 : 0.02), 0, 1),
               v: clamp(c.hsv.v + dy * (big ? 0.1 : 0.02), 0, 1),
            }),
         )}
         style={{
            position: "relative",
            height: h,
            cursor: "crosshair",
            touchAction: "none",
            userSelect: "none",
            background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,transparent),hsl(${c.hsv.h},100%,50%)`,
         }}
      >
         <Thumb x={c.hsv.s} y={1 - c.hsv.v} />
      </div>
   );
}

function Bar({
   kind,
   c,
   vertical = false,
   box,
}: {
   kind: "hue" | "alpha";
   c: ColorApi;
   vertical?: boolean;
   box?: CSSProperties;
}) {
   const hue = kind === "hue";
   const t = hue ? c.hsv.h / 360 : c.hsv.a;
   const d = useDrag((x, y) => {
      const p = vertical ? y : x;
      c.set(
         hue
            ? { ...c.hsv, h: p * 359.99 }
            : { ...c.hsv, a: Math.round(p * 100) / 100 },
      );
   });
   const dir = vertical ? "to bottom" : "to right";
   const { r, g, b } = c.rgb;
   const bg = hue
      ? `linear-gradient(${dir},#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)`
      : `linear-gradient(${dir},rgba(${r},${g},${b},0),rgb(${r},${g},${b})),${CHECKER}`;
   return (
      <div
         {...d}
         role="slider"
         aria-label={hue ? "Hue" : "Opacity"}
         aria-valuenow={hue ? Math.round(c.hsv.h) : Math.round(c.hsv.a * 100)}
         tabIndex={0}
         onKeyDown={kb((dx, dy, big) => {
            const k = vertical ? -dy : dx;
            c.set(
               hue
                  ? { ...c.hsv, h: (c.hsv.h + k * (big ? 20 : 4) + 360) % 360 }
                  : {
                       ...c.hsv,
                       a: clamp(
                          Math.round((c.hsv.a + k * (big ? 0.1 : 0.02)) * 100) /
                             100,
                          0,
                          1,
                       ),
                    },
            );
         })}
         style={{
            position: "relative",
            height: 12,
            borderRadius: 2,
            cursor: "pointer",
            touchAction: "none",
            userSelect: "none",
            background: bg,
            ...box,
         }}
      >
         <Thumb x={vertical ? 0.5 : t} y={vertical ? t : 0.5} />
      </div>
   );
}

function Sw({
   color,
   c,
   size = 16,
   r = 2,
}: {
   color: string;
   c: ColorApi;
   size?: number;
   r?: number | string;
}) {
   const on = color.toLowerCase() === c.hex.toLowerCase();
   return (
      <button
         type="button"
         aria-label={`Use ${color}`}
         title={color}
         onClick={() => c.setHex(color)}
         style={{
            width: size,
            height: size,
            padding: 0,
            border: 0,
            borderRadius: r,
            background: color,
            cursor: "pointer",
            flexShrink: 0,
            boxShadow: on
               ? `0 0 0 2px var(--cp-paper),0 0 0 4px ${color}`
               : "inset 0 0 0 1px var(--cp-border)",
         }}
      />
   );
}

function Preview({
   c,
   w = 24,
   h = 24,
}: {
   c: ColorApi;
   w?: number;
   h?: number;
}) {
   return (
      <div
         style={{
            width: w,
            height: h,
            borderRadius: 3,
            background: CHECKER,
            overflow: "hidden",
            flexShrink: 0,
         }}
      >
         <div style={{ width: "100%", height: "100%", background: rgba(c) }} />
      </div>
   );
}

function HexIn({
   c,
   bare = false,
   style,
}: {
   c: ColorApi;
   bare?: boolean;
   style?: CSSProperties;
}) {
   const shown = bare ? c.hex.slice(1, 7) : c.hex.slice(0, 7);
   const [t, setT] = useState(shown);
   const [focus, setFocus] = useState(false);
   useEffect(() => {
      if (!focus) setT(shown);
   }, [shown, focus]);
   return (
      <input
         value={t}
         spellCheck={false}
         aria-label="Hex color"
         onFocus={() => setFocus(true)}
         onBlur={() => setFocus(false)}
         onChange={(e) => {
            const v = e.target.value;
            setT(v);
            c.setHex(v.startsWith("#") ? v : "#" + v);
         }}
         style={{ ...INPUT, ...style }}
      />
   );
}

function Num({
   cap,
   v,
   on,
   max = 255,
   style,
   top = false,
}: {
   cap?: string;
   v: number;
   on: (n: number) => void;
   max?: number;
   style?: CSSProperties;
   top?: boolean;
}) {
   return (
      <label
         style={{
            display: "flex",
            flexDirection: "column",
            gap: 3,
            flex: 1,
            minWidth: 0,
            textAlign: "center",
            color: "var(--cp-muted)",
         }}
      >
         {top && cap}
         <input
            type="number"
            min={0}
            max={max}
            value={v}
            aria-label={cap}
            onChange={(e) =>
               on(clamp(Math.round(Number(e.target.value)) || 0, 0, max))
            }
            style={{ ...INPUT, ...style }}
         />
         {!top && cap}
      </label>
   );
}
const Cap = ({
   cap,
   children,
   flex = 1,
}: {
   cap: string;
   children: ReactElement;
   flex?: number;
}) => (
   <label
      style={{
         display: "flex",
         flexDirection: "column",
         gap: 3,
         flex,
         minWidth: 0,
         textAlign: "center",
         color: "var(--cp-muted)",
      }}
   >
      {children}
      {cap}
   </label>
);
const rgbRow = (c: ColorApi, style?: CSSProperties) => (
   <>
      <Num cap="R" v={c.rgb.r} on={(n) => c.setRgb({ r: n })} style={style} />
      <Num cap="G" v={c.rgb.g} on={(n) => c.setRgb({ g: n })} style={style} />
      <Num cap="B" v={c.rgb.b} on={(n) => c.setRgb({ b: n })} style={style} />
   </>
);

/* ================= variants ================= */
function Sketch({ c, presets }: VP) {
   return (
      <div style={{ ...CARD, width: 200, padding: 10 }}>
         <div style={{ borderRadius: 2, overflow: "hidden" }}>
            <Area c={c} h={150} />
         </div>
         <div style={row(10, { marginTop: 10 })}>
            <div
               style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
               }}
            >
               <Bar kind="hue" c={c} />
               <Bar kind="alpha" c={c} />
            </div>
            <Preview c={c} />
         </div>
         <div style={row(6, { marginTop: 10, alignItems: "flex-start" })}>
            <Cap cap="Hex" flex={2}>
               <HexIn c={c} bare />
            </Cap>
            {rgbRow(c)}
            <Num
               cap="A"
               v={Math.round(c.hsv.a * 100)}
               max={100}
               on={(n) => c.set({ ...c.hsv, a: n / 100 })}
            />
         </div>
         <div
            style={{
               display: "grid",
               gridTemplateColumns: "repeat(8,16px)",
               justifyContent: "space-between",
               rowGap: 10,
               marginTop: 10,
               paddingTop: 10,
               borderTop: "1px solid var(--cp-divider)",
            }}
         >
            {list(presets, SKETCH).map((p) => (
               <Sw key={p} color={p} c={c} />
            ))}
         </div>
      </div>
   );
}

function Photoshop({ c, initial, onAccept, onCancel }: VP) {
   const { h, s, v } = c.hsv;
   const ps = (label: string, input: ReactElement, unit = "") => (
      <label style={row(6, { fontSize: 12 })}>
         <span style={{ width: 14, textAlign: "right" }}>{label}</span>
         <div style={{ width: 52 }}>{input}</div>
         <span>{unit}</span>
      </label>
   );
   return (
      <div
         style={{
            ...CARD,
            width: 460,
            maxWidth: "100%",
            background: "var(--cp-ps-bg)",
         }}
      >
         <div
            style={{
               background: "var(--cp-ps-title)",
               textAlign: "center",
               padding: 6,
               fontSize: 12,
               borderBottom: "1px solid var(--cp-border)",
               borderRadius: "var(--cp-radius) var(--cp-radius) 0 0",
            }}
         >
            Color Picker
         </div>
         <div
            style={row(12, {
               padding: 12,
               alignItems: "flex-start",
               flexWrap: "wrap",
            })}
         >
            <div
               style={{
                  width: 256,
                  maxWidth: "100%",
                  boxShadow: "0 0 0 1px var(--cp-border)",
               }}
            >
               <Area c={c} h={256} />
            </div>
            <Bar
               kind="hue"
               c={c}
               vertical
               box={{
                  width: 20,
                  height: 256,
                  borderRadius: 0,
                  boxShadow: "0 0 0 1px var(--cp-border)",
               }}
            />
            <div
               style={{
                  width: 80,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
               }}
            >
               <Button
                  size="small"
                  variant="contained"
                  disableElevation
                  onClick={() => onAccept?.(c.hex)}
               >
                  OK
               </Button>
               <Button
                  size="small"
                  variant="outlined"
                  onClick={() => {
                     c.setHex(initial);
                     onCancel?.();
                  }}
               >
                  Cancel
               </Button>
               <div style={{ textAlign: "center", marginTop: 4 }}>
                  new
                  <div
                     style={{
                        height: 32,
                        background: c.hex.slice(0, 7),
                        boxShadow: "0 0 0 1px var(--cp-border)",
                     }}
                  />
                  <div
                     style={{
                        height: 32,
                        background: initial.slice(0, 7),
                        boxShadow: "0 0 0 1px var(--cp-border)",
                     }}
                  />
                  current
               </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
               {ps(
                  "H",
                  <Num
                     v={Math.round(h)}
                     max={360}
                     on={(n) => c.set({ ...c.hsv, h: n })}
                  />,
                  "°",
               )}
               {ps(
                  "S",
                  <Num
                     v={Math.round(s * 100)}
                     max={100}
                     on={(n) => c.set({ ...c.hsv, s: n / 100 })}
                  />,
                  "%",
               )}
               {ps(
                  "V",
                  <Num
                     v={Math.round(v * 100)}
                     max={100}
                     on={(n) => c.set({ ...c.hsv, v: n / 100 })}
                  />,
                  "%",
               )}
               {ps("R", <Num v={c.rgb.r} on={(n) => c.setRgb({ r: n })} />)}
               {ps("G", <Num v={c.rgb.g} on={(n) => c.setRgb({ g: n })} />)}
               {ps("B", <Num v={c.rgb.b} on={(n) => c.setRgb({ b: n })} />)}
               {ps("#", <HexIn c={c} bare />)}
            </div>
         </div>
      </div>
   );
}

function Github({ c, presets }: VP) {
   return (
      <div style={{ position: "relative", marginTop: 8, width: "fit-content" }}>
         <div
            style={{
               position: "absolute",
               top: -5,
               left: 10,
               width: 10,
               height: 10,
               background: "var(--cp-paper)",
               transform: "rotate(45deg)",
               boxShadow: "-1px -1px 0 var(--cp-divider)",
            }}
         />
         <div
            style={{
               ...CARD,
               padding: 5,
               display: "grid",
               gridTemplateColumns: "repeat(8,25px)",
               gap: 0,
            }}
         >
            {list(presets, GITHUB).map((p) => (
               <div key={p} style={{ padding: 2 }}>
                  <Sw color={p} c={c} size={21} />
               </div>
            ))}
         </div>
      </div>
   );
}

const HueOnly = ({ c }: VP) => (
   <div style={{ width: 250 }}>
      <Bar kind="hue" c={c} box={{ height: 10 }} />
   </div>
);
const AlphaOnly = ({ c }: VP) => (
   <div style={{ width: 250 }}>
      <Bar kind="alpha" c={c} box={{ height: 10 }} />
   </div>
);

function Block({ c, presets }: VP) {
   return (
      <div style={{ ...CARD, width: 170, overflow: "hidden" }}>
         <div
            style={{
               height: 100,
               background: c.hex.slice(0, 7),
               color: textOn(c.hex),
               display: "grid",
               placeItems: "center",
               fontSize: 18,
            }}
         >
            {c.hex.slice(0, 7).toUpperCase()}
         </div>
         <div style={{ padding: 10 }}>
            <div
               style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(5,22px)",
                  justifyContent: "space-between",
                  rowGap: 8,
               }}
            >
               {list(presets, BLOCK).map((p) => (
                  <Sw key={p} color={p} c={c} size={22} />
               ))}
            </div>
            <div style={{ marginTop: 10 }}>
               <HexIn c={c} style={{ textAlign: "left", padding: 6 }} />
            </div>
         </div>
      </div>
   );
}

function Twitter({ c, presets }: VP) {
   return (
      <div
         style={{
            ...CARD,
            width: 276,
            padding: 10,
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
         }}
      >
         {list(presets, TWITTER).map((p) => (
            <Sw key={p} color={p} c={c} size={30} r={4} />
         ))}
         <div style={row(0)}>
            <div
               style={{
                  width: 30,
                  height: 30,
                  background: "var(--cp-hover)",
                  display: "grid",
                  placeItems: "center",
                  color: "var(--cp-muted)",
                  borderRadius: "4px 0 0 4px",
               }}
            >
               #
            </div>
            <HexIn
               c={c}
               bare
               style={{
                  width: 96,
                  height: 30,
                  borderRadius: "0 4px 4px 0",
                  textAlign: "left",
                  fontSize: 13,
               }}
            />
         </div>
      </div>
   );
}

function Circle({ c, presets }: VP) {
   return (
      <div style={{ width: 252, display: "flex", flexWrap: "wrap", gap: 14 }}>
         {list(presets, PALETTE.slice(0, 18)).map((p) => {
            const on = p.toLowerCase() === c.hex.toLowerCase();
            return (
               <button
                  key={p}
                  type="button"
                  aria-label={`Use ${p}`}
                  title={p}
                  onClick={() => c.setHex(p)}
                  style={{
                     width: 28,
                     height: 28,
                     padding: 0,
                     border: 0,
                     borderRadius: "50%",
                     background: "transparent",
                     cursor: "pointer",
                     boxShadow: `inset 0 0 0 ${on ? 3 : 14}px ${p}`,
                     transition: "box-shadow .15s",
                  }}
               />
            );
         })}
      </div>
   );
}

function SliderV({ c }: VP) {
   const { h, s, v } = c.hsv;
   const cur = v * (1 - s / 2);
   return (
      <div style={{ width: 300 }}>
         <Bar kind="hue" c={c} box={{ height: 10, borderRadius: 0 }} />
         <div style={{ display: "flex", gap: 2, marginTop: 10 }}>
            {[0.8, 0.65, 0.5, 0.35, 0.2].map((l) => (
               <button
                  key={l}
                  type="button"
                  aria-label={`Lightness ${l}`}
                  onClick={() => c.set({ ...hslToHsv(h, 0.5, l), a: c.hsv.a })}
                  style={{
                     flex: 1,
                     height: 24,
                     border: 0,
                     padding: 0,
                     cursor: "pointer",
                     background: `hsl(${h},50%,${l * 100}%)`,
                     outline:
                        Math.abs(cur - l) < 0.075
                           ? "2px solid var(--cp-text)"
                           : "none",
                     outlineOffset: 1,
                  }}
               />
            ))}
         </div>
      </div>
   );
}

function Compact({ c, presets }: VP) {
   return (
      <div style={{ ...CARD, width: 244, padding: "8px 8px 10px" }}>
         <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {list(presets, COMPACT).map((p) => (
               <Sw key={p} color={p} c={c} size={15} r={0} />
            ))}
         </div>
         <div style={row(6, { marginTop: 10, alignItems: "flex-start" })}>
            <div
               style={{
                  width: 14,
                  height: 14,
                  marginTop: 5,
                  background: c.hex.slice(0, 7),
                  flexShrink: 0,
               }}
            />
            <Cap cap="hex" flex={2}>
               <HexIn c={c} />
            </Cap>
            {rgbRow(c)}
         </div>
      </div>
   );
}

function Material({ c }: VP) {
   const ul: CSSProperties = {
      boxShadow: "none",
      borderBottom: "1px solid var(--cp-border)",
      borderRadius: 0,
      fontSize: 13,
      padding: "4px 0",
   };
   return (
      <div style={{ ...CARD, width: 190, padding: 16, borderRadius: 2 }}>
         <label style={{ display: "block", color: "var(--cp-muted)" }}>
            hex
            <HexIn
               c={c}
               style={{
                  ...ul,
                  textAlign: "left",
                  fontSize: 15,
                  borderBottom: `2px solid ${c.hex.slice(0, 7)}`,
                  color: "var(--cp-text)",
                  display: "block",
               }}
            />
         </label>
         <div style={row(10, { marginTop: 14, alignItems: "flex-start" })}>
            <Num
               top
               cap="r"
               v={c.rgb.r}
               on={(n) => c.setRgb({ r: n })}
               style={ul}
            />
            <Num
               top
               cap="g"
               v={c.rgb.g}
               on={(n) => c.setRgb({ g: n })}
               style={ul}
            />
            <Num
               top
               cap="b"
               v={c.rgb.b}
               on={(n) => c.setRgb({ b: n })}
               style={ul}
            />
         </div>
      </div>
   );
}

function Swatches({ c, presets }: VP) {
   const fam = list(presets, PALETTE);
   const groups: string[][] = [];
   for (let i = 0; i < fam.length; i += 5) groups.push(fam.slice(i, i + 5));
   return (
      <div style={{ ...CARD, width: 256, padding: 10 }}>
         <div
            style={{
               height: 250,
               overflowY: "auto",
               display: "flex",
               flexDirection: "column",
               gap: 10,
            }}
         >
            {groups.map((g, gi) => (
               <div key={gi} style={{ display: "flex", flexShrink: 0 }}>
                  {g.map((b) => (
                     <div
                        key={b}
                        style={{
                           flex: 1,
                           display: "flex",
                           flexDirection: "column",
                        }}
                     >
                        {shades(b).map((sh) => (
                           <button
                              key={sh}
                              type="button"
                              aria-label={`Use ${sh}`}
                              title={sh}
                              onClick={() => c.setHex(sh)}
                              style={{
                                 height: 30,
                                 border: 0,
                                 padding: 0,
                                 background: sh,
                                 cursor: "pointer",
                                 color: textOn(sh),
                                 fontSize: 16,
                              }}
                           >
                              {sh.toLowerCase() === c.hex.toLowerCase()
                                 ? "✓"
                                 : ""}
                           </button>
                        ))}
                     </div>
                  ))}
               </div>
            ))}
         </div>
      </div>
   );
}

const VARIANTS: Record<Variant, (p: VP) => ReactElement> = {
   sketch: Sketch,
   photoshop: Photoshop,
   github: Github,
   hue: HueOnly,
   alpha: AlphaOnly,
   block: Block,
   twitter: Twitter,
   circle: Circle,
   slider: SliderV,
   compact: Compact,
   material: Material,
   swatches: Swatches,
};

/* ================= public component ================= */
export default function ColorPicker({
   variant = "sketch",
   value,
   onChange,
   presets,
   onAccept,
   onCancel,
}: ColorPickerProps) {
   const c = useColor(value, onChange);
   const initial = useRef(c.hex);
   const t = useTheme();
   const dark = t.palette.mode === "dark";
   const vars = {
      "--cp-paper": t.palette.background.paper,
      "--cp-text": t.palette.text.primary,
      "--cp-muted": t.palette.text.secondary,
      "--cp-divider": t.palette.divider,
      "--cp-border": alpha(t.palette.text.primary, dark ? 0.3 : 0.22),
      "--cp-input": dark ? alpha("#fff", 0.06) : t.palette.background.paper,
      "--cp-hover": t.palette.action.hover,
      "--cp-shadow": t.shadows[8],
      "--cp-radius": `${t.shape.borderRadius}px`,
      "--cp-font": t.typography.fontFamily ?? "system-ui,sans-serif",
      "--cp-ca": dark ? "#555" : "#d9d9d9",
      "--cp-cb": dark ? "#333" : "#fff",
      "--cp-ps-bg": dark ? t.palette.grey[800] : t.palette.grey[300],
      "--cp-ps-title": dark ? t.palette.grey[900] : t.palette.grey[200],
   } as CSSProperties;
   const V = VARIANTS[variant];
   return (
      <div style={{ display: "contents", ...vars }}>
         <V
            c={c}
            presets={presets}
            initial={initial.current}
            onAccept={onAccept}
            onCancel={onCancel}
         />
      </div>
   );
}
