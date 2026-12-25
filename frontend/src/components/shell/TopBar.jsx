import { T, FONT_UI, FONT_HEAD, rgba } from "../../theme";
import Icon from "./Icon";

const LIGHT = { close: "#ff5f57", minimize: "#febc2e", zoom: "#28c840" };
const LightBtn = ({ kind, glyph, title, onClick }) => (
  <button type="button" onClick={onClick} title={title} aria-label={title} style={{
    width: 12, height: 12, borderRadius: "50%", border: "none", padding: 0, cursor: "pointer",
    background: LIGHT[kind], display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: 8, lineHeight: 1, color: "rgba(0,0,0,0.65)", fontFamily: "system-ui",
  }}><span className="tl-glyph">{glyph}</span></button>
);
const TrafficLights = ({ onHide, onMinimize, onToggleMaximize }) => (
  <div className="traffic-lights" style={{ display: "flex", gap: 8, marginRight: 4, WebkitAppRegion: "no-drag" }}>
    <LightBtn kind="close" glyph="×" title="Close (hides to the menu bar)" onClick={onHide} />
    <LightBtn kind="minimize" glyph="–" title="Minimize (hides to the menu bar)" onClick={onMinimize} />
    <LightBtn kind="zoom" glyph="⤢" title="Maximize" onClick={onToggleMaximize} />
  </div>
);

const IconBtn = ({ name, title, onClick, accent, active }) => (
    <button onClick={onClick} title={title} style={{ position: "relative", width: 30, height: 30, borderRadius: 8, border: "none", background: active ? rgba(accent, 0.14) : "transparent", color: active ? accent : T.textSub, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <Icon name={name} size={18} />
    </button>
  );

export default function TopBar({ accent, status, modeLabel, right, widget }) {
  const word = status.charAt(0) + status.slice(1).toLowerCase();
  return (
    <div style={{
      position: "fixed", top: 0, left: 64, right: 0, height: 48, zIndex: 100,
      display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 16px 0 18px", fontFamily: FONT_UI,
      // In the Electron panel this bar IS the window: drag it to move, buttons opt back out.
      WebkitAppRegion: widget ? "drag" : undefined,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        {widget && <TrafficLights onHide={widget.onHide} onMinimize={widget.onMinimize} onToggleMaximize={widget.onToggleMaximize} />}
        <span style={{ fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 15, letterSpacing: "0.16em", color: T.text }}>NEXT</span>
        <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: T.textSub }}>
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: accent, transition: "background .4s", animation: status !== "STANDBY" ? "n-pulse 1.1s infinite" : "none" }} />{word}
        </span>
        {modeLabel && <span style={{ fontSize: 11, color: accent, padding: "2px 9px", borderRadius: 99, background: rgba(accent, 0.12) }}>{modeLabel}</span>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {right}
        {widget && (
          <span style={{ WebkitAppRegion: "no-drag" }}>
            <IconBtn name="pin" title={widget.pinned ? "Always on top — click to unpin" : "Click to keep on top"}
              onClick={widget.onTogglePin} accent={accent} active={widget.pinned} />
          </span>
        )}
      </div>
    </div>
  );
}
