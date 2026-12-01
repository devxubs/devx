import { useState, useRef, useEffect } from "react";

/* ---------- color helpers ---------- */
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

function hsvToRgb(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)].map((x) => Math.round(x * 255));
}

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

const toHex = (rgb) => "#" + rgb.map((x) => x.toString(16).padStart(2, "0")).join("");

function parseHex(str) {
  let s = str.trim().replace("#", "");
  if (s.length === 3) s = s.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
}

const DEFAULT_PRESETS = [
  "#ef4444", "#f97316", "#eab308", "#22c55e",
  "#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899",
  "#111827", "#6b7280", "#d1d5db", "#ffffff",
];

/* ---------- drag surface ---------- */
function useDrag(onMove) {
  const ref = useRef(null);
  const handle = (e) => {
    const rect = ref.current.getBoundingClientRect();
    onMove(
      clamp((e.clientX - rect.left) / rect.width, 0, 1),
      clamp((e.clientY - rect.top) / rect.height, 0, 1)
    );
  };
  return {
    ref,
    onPointerDown: (e) => { e.currentTarget.setPointerCapture(e.pointerId); handle(e); },
    onPointerMove: (e) => { if (e.buttons) handle(e); },
  };
}

/* ---------- component ---------- */
export default function ColorPicker({ value = "#3b82f6", onChange, presets = DEFAULT_PRESETS }) {
  const initial = parseHex(value) || [59, 130, 246];
  const [hsv, setHsv] = useState(() => rgbToHsv(...initial));
  const [hexText, setHexText] = useState(toHex(initial));
  const [copied, setCopied] = useState(false);

  const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
  const hex = toHex(rgb);

  // sync when parent changes `value`
  useEffect(() => {
    const parsed = parseHex(value);
    if (parsed && toHex(parsed) !== hex) {
      setHsv(rgbToHsv(...parsed));
      setHexText(toHex(parsed));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const update = (next) => {
    setHsv(next);
    const nextHex = toHex(hsvToRgb(next.h, next.s, next.v));
    setHexText(nextHex);
    onChange?.(nextHex);
  };

  const setFromRgb = (arr) => update(rgbToHsv(...arr.map((x) => clamp(Math.round(x) || 0, 0, 255))));

  const area = useDrag((x, y) => update({ ...hsv, s: x, v: 1 - y }));
  const hue = useDrag((x) => update({ ...hsv, h: x * 360 }));

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hex);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch { /* clipboard unavailable */ }
  };

  const S = styles;
  return (
    <div style={S.card}>
      <div
        {...area}
        role="slider"
        aria-label="Saturation and brightness"
        aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        tabIndex={0}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02;
          const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
          if (d) { e.preventDefault(); update({ ...hsv, s: clamp(hsv.s + d[0], 0, 1), v: clamp(hsv.v + d[1], 0, 1) }); }
        }}
        style={{ ...S.area, background: `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,transparent),hsl(${hsv.h},100%,50%)` }}
      >
        <div style={{ ...S.thumb, left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
      </div>

      <div
        {...hue}
        role="slider"
        aria-label="Hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        tabIndex={0}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 20 : 4;
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            update({ ...hsv, h: (hsv.h + (e.key === "ArrowRight" ? step : -step) + 360) % 360 });
          }
        }}
        style={S.hue}
      >
        <div style={{ ...S.thumb, left: `${(hsv.h / 360) * 100}%`, top: "50%", background: `hsl(${hsv.h},100%,50%)` }} />
      </div>

      <div style={S.row}>
        <div style={{ ...S.swatch, background: hex }} aria-hidden="true" />
        <label style={S.field}>
          <span style={S.label}>Hex</span>
          <input
            style={S.input}
            value={hexText}
            spellCheck={false}
            onChange={(e) => {
              setHexText(e.target.value);
              const p = parseHex(e.target.value);
              if (p) { setHsv(rgbToHsv(...p)); onChange?.(toHex(p)); }
            }}
            onBlur={() => setHexText(hex)}
          />
        </label>
        <button type="button" style={S.button} onClick={copy}>{copied ? "Copied" : "Copy"}</button>
      </div>

      <div style={S.row}>
        {["R", "G", "B"].map((ch, i) => (
          <label key={ch} style={S.field}>
            <span style={S.label}>{ch}</span>
            <input
              style={S.input}
              type="number"
              min={0}
              max={255}
              value={rgb[i]}
              onChange={(e) => { const n = [...rgb]; n[i] = Number(e.target.value); setFromRgb(n); }}
            />
          </label>
        ))}
      </div>

      {presets?.length > 0 && (
        <div style={S.presets}>
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              aria-label={`Use ${p}`}
              title={p}
              onClick={() => setFromRgb(parseHex(p))}
              style={{ ...S.preset, background: p, outline: p.toLowerCase() === hex ? "2px solid #111827" : "none" }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- styles ---------- */
const styles = {
  card: { width: 280, padding: 14, borderRadius: 14, background: "#fff", color: "#111827", border: "1px solid #e5e7eb", boxShadow: "0 8px 24px rgba(0,0,0,.08)", display: "flex", flexDirection: "column", gap: 12, fontFamily: "system-ui, sans-serif", boxSizing: "border-box" },
  area: { position: "relative", height: 160, borderRadius: 8, cursor: "crosshair", touchAction: "none", userSelect: "none" },
  hue: { position: "relative", height: 12, borderRadius: 6, cursor: "pointer", touchAction: "none", userSelect: "none", background: "linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)" },
  thumb: { position: "absolute", width: 16, height: 16, borderRadius: "50%", border: "2px solid #fff", boxShadow: "0 0 0 1px rgba(0,0,0,.35), 0 1px 4px rgba(0,0,0,.4)", transform: "translate(-50%,-50%)", pointerEvents: "none" },
  row: { display: "flex", gap: 8, alignItems: "flex-end" },
  swatch: { width: 36, height: 36, borderRadius: 8, border: "1px solid rgba(0,0,0,.15)", flexShrink: 0 },
  field: { display: "flex", flexDirection: "column", gap: 3, flex: 1, minWidth: 0 },
  label: { fontSize: 11, color: "#6b7280" },
  input: { width: "100%", boxSizing: "border-box", padding: "6px 8px", fontSize: 13, border: "1px solid #d1d5db", borderRadius: 6, background: "#fff", color: "inherit", fontFamily: "ui-monospace, monospace" },
  button: { padding: "7px 12px", fontSize: 13, borderRadius: 6, border: "1px solid #d1d5db", background: "#f9fafb", color: "#111827", cursor: "pointer" },
  presets: { display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8 },
  preset: { aspectRatio: "1", borderRadius: 6, border: "1px solid rgba(0,0,0,.15)", cursor: "pointer", outlineOffset: 2, padding: 0 },
};
