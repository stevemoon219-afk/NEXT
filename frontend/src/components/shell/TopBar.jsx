import { T, FONT_UI, FONT_HEAD, rgba } from "../../theme";
import Icon from "./Icon";

const LIGHT = { close: "#ff5f57", minimize: "#febc2e", zoom: "#28c840" };
const LightBtn = ({ kind, glyph, title, onClick }) => (
  <button onClick={onClick} title={title} style={{
    width: 12, height: 12, borderRadius: "50%", border: "none", padding: 0, cursor: "pointer",
    background: LIGHT[kind], display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: 8, lineHeight: 1, color: "rgba(0,0,0,0.55)", fontFamily: "system-ui",
  }}>{glyph}</button>
);
const TrafficLights = ({ onHide, onMinimize, onToggleMaximize }) => (
  <div style={{ display: "flex", gap: 8, marginRight: 4, WebkitAppRegion: "no-drag" }} title="">
    <LightBtn kind="close" glyph="×" title="Close (hides to the menu bar)" onClick={onHide} />
    <LightBtn kind="minimize" glyph="–" title="Minimize (hides to the menu bar)" onClick={onMinimize} />
    <LightBtn kind="zoom" glyph="⤢" title="Maximize" onClick={onToggleMaximize} />
  </div>
);

const IconBtn = ({ name, title, onClick, dot, accent, active }) => (
    <button onClick={onClick} title={title} style={{ position: "relative", width: 30, height: 30, borderRadius: 8, border: "none", background: active ? rgba(accent, 0.14) : "transparent", color: active ? accent : T.textSub, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <Icon name={name} size={18} />
      {dot && <span style={{ position: "absolute", top: 5, right: 5, width: 5, height: 5, borderRadius: "50%", background: accent, boxShadow: `0 0 6px ${accent}` }} />}
    </button>
  );

export default function TopBar({ accent, status, modeLabel, onSettings, onMemory, onNotifications, right, widget }) {
  return (
    <div style={{
      position: "fixed", top: 0, left: 58, right: 0, height: 44, zIndex: 100,
      background: "rgba(6,9,20,0.7)", backdropFilter: T.blur, borderBottom: `1px solid ${T.borderSub}`,
      display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 14px 0 16px", fontFamily: FONT_UI,
      // In the Electron panel this bar IS the window: drag it to move, buttons opt back out.
      WebkitAppRegion: widget ? "drag" : undefined,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {widget && <TrafficLights onHide={widget.onHide} onMinimize={widget.onMinimize} onToggleMaximize={widget.onToggleMaximize} />}
        <span style={{ fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 17, letterSpacing: "0.12em", color: T.text, textShadow: `0 0 18px ${rgba(accent, 0.45)}` }}>NEXT</span>
        {modeLabel && <span style={{ fontSize: 10, letterSpacing: "0.12em", color: accent, padding: "2px 8px", borderRadius: 4, background: rgba(accent, 0.1), border: `1px solid ${rgba(accent, 0.3)}` }}>{modeLabel.toUpperCase()}</span>}
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10, letterSpacing: "0.14em", color: T.textSub }}>
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: accent, boxShadow: `0 0 8px ${accent}`, animation: status !== "STANDBY" ? "n-pulse 1.1s infinite" : "none" }} />{status}
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        {right}
        <div style={{ display: "flex", gap: 2, WebkitAppRegion: widget ? "no-drag" : undefined }}>
          <IconBtn name="user"  title="My Knowledge & Prefs" onClick={onMemory} accent={accent} />
          <IconBtn name="users" title="Notifications" onClick={onNotifications} dot accent={accent} />
          <IconBtn name="settings" title="Settings" onClick={onSettings} accent={accent} />
          {widget && (
            <IconBtn name="pin" title={widget.pinned ? "Always on top — click to unpin" : "Click to keep on top"}
              onClick={widget.onTogglePin} accent={accent} active={widget.pinned} />
          )}
        </div>
      </div>
    </div>
  );
}
