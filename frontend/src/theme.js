/**
 * Design tokens for the NEXT shell — translucent panels, soft glows, crisp type.
 * Accent shifts with assistant state and active mode (state-aware color system).
 */
export const FONT_UI   = "'Inter','SF Pro Text',system-ui,sans-serif";
export const FONT_MONO = "'SF Mono','JetBrains Mono',ui-monospace,Menlo,monospace";
export const FONT_HEAD = "'Orbitron','Inter',sans-serif";

export const T = {
  bg:        "#060913",
  panel:     "rgba(12,16,30,0.68)",
  panelSolid:"rgba(12,16,30,0.94)",
  panelHead: "rgba(255,255,255,0.03)",
  border:    "rgba(255,255,255,0.09)",
  borderSub: "rgba(255,255,255,0.06)",
  text:      "rgba(235,240,252,0.92)",
  textSub:   "rgba(202,213,242,0.68)",
  textMuted: "rgba(186,200,235,0.50)",
  blur:      "blur(18px) saturate(150%)",
  radius:    14,
  green:     "#22e39a",
  blue:      "#4f8cff",
  cyan:      "#22d3ee",
  purple:    "#a86bff",
  orange:    "#ffb547",
  red:       "#ff5d6c",
};

export const inputStyle = {
  width: "100%", padding: "9px 12px", borderRadius: 9, outline: "none", fontFamily: FONT_UI, fontSize: 13,
  background: "rgba(255,255,255,0.045)", border: `1px solid ${T.border}`, color: T.text,
};

export const STATUS_ACCENT = {
  STANDBY:    T.blue,
  LISTENING:  T.green,
  PROCESSING: T.orange,
  SPEAKING:   T.purple,
  ERROR:      T.red,
};
export const MODE_ACCENT = {
  workspace: T.green,   // building / task completion
  teach:     T.blue,
  split:     T.cyan,
  research:  T.purple,  // synthesis
  deep:      T.orange,  // heavy reasoning
};

export function hexRgb(hex) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map(c => c + c).join("") : h, 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}
export const rgba = (hex, a) => `rgba(${hexRgb(hex)},${a})`;

/** Effective accent: active mode wins, otherwise assistant status. */
export function accentFor(status, mode) {
  return (mode && mode !== "normal" && MODE_ACCENT[mode]) || STATUS_ACCENT[status] || T.blue;
}

export const fmtClock = d => d.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit" });
