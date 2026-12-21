/**
 * Design tokens for the NEXT shell — translucent panels, soft glows, crisp type.
 * Accent shifts with assistant state and active mode (state-aware color system).
 */
export const FONT_UI   = "'Inter','SF Pro Text',system-ui,sans-serif";
export const FONT_MONO = "'SF Mono','JetBrains Mono',ui-monospace,Menlo,monospace";
export const FONT_HEAD = "'Orbitron','Inter',sans-serif";

export const T = {
  bg:        "#04060f",
  panel:     "rgba(12,16,30,0.6)",
  panelHead: "rgba(255,255,255,0.03)",
  border:    "rgba(255,255,255,0.07)",
  borderSub: "rgba(255,255,255,0.05)",
  text:      "rgba(232,238,255,0.9)",
  textSub:   "rgba(200,210,240,0.55)",
  textMuted: "rgba(180,195,235,0.4)",
  blur:      "blur(18px) saturate(150%)",
  radius:    14,
  green:     "#22e39a",
  blue:      "#4f8cff",
  cyan:      "#22d3ee",
  purple:    "#a86bff",
  orange:    "#ffb547",
  red:       "#ff5d6c",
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
