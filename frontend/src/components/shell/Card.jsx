import { T, FONT_UI } from "../../theme";
import Icon from "./Icon";

/** Translucent panel with a titled header and an optional ⋯ action. */
export default function Card({ title, onMore, onClose, children, style = {}, bodyStyle = {}, accent }) {
  return (
    <div style={{
      display: "flex", flexDirection: "column", minHeight: 0,
      background: T.panel, backdropFilter: T.blur,
      border: `1px solid ${T.border}`, borderRadius: T.radius,
      boxShadow: `0 8px 30px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.04)${accent ? `, 0 0 0 1px ${accent}22` : ""}`,
      overflow: "hidden", fontFamily: FONT_UI, ...style,
    }}>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "8px 12px", background: T.panelHead, borderBottom: `1px solid ${T.borderSub}`, flexShrink: 0,
      }}>
        <span style={{ fontSize: 12.5, fontWeight: 500, color: T.text, letterSpacing: "0.01em" }}>{title}</span>
        <div style={{ display: "flex", gap: 6 }}>
          {onMore && <button onClick={onMore} title="Open" style={btn}><Icon name="dots" size={14} /></button>}
          {onClose && <button onClick={onClose} title="Close" style={btn}><Icon name="close" size={13} /></button>}
        </div>
      </div>
      <div style={{ padding: 12, overflow: "auto", minHeight: 0, flex: 1, ...bodyStyle }}>{children}</div>
    </div>
  );
}
const btn = { background: "transparent", border: "none", color: T.textSub, cursor: "pointer", padding: 2, display: "flex" };
