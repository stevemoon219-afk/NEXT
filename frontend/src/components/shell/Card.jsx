import { T, FONT_UI } from "../../theme";
import Icon from "./Icon";

/** Quiet panel: a small title, an optional open / close action, and the content. */
export default function Card({ title, onMore, onClose, children, style = {}, bodyStyle = {} }) {
  return (
    <section style={{
      display: "flex", flexDirection: "column", minHeight: 0,
      background: T.panel, backdropFilter: T.blur,
      border: `1px solid ${T.border}`, borderRadius: T.radius,
      overflow: "hidden", fontFamily: FONT_UI, ...style,
    }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "11px 12px 0 14px", flexShrink: 0 }}>
        <h2 style={{ margin: 0, fontSize: 12, fontWeight: 500, color: T.textSub, letterSpacing: "0.01em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</h2>
        <div style={{ display: "flex", gap: 2 }}>
          {onMore && <button onClick={onMore} title="Open" style={btn}><Icon name="open" size={14} /></button>}
          {onClose && <button onClick={onClose} title="Close" style={btn}><Icon name="close" size={13} /></button>}
        </div>
      </header>
      <div style={{ padding: "8px 14px 12px", overflow: "auto", minHeight: 0, flex: 1, ...bodyStyle }}>{children}</div>
    </section>
  );
}
const btn = { width: 24, height: 24, borderRadius: 6, background: "transparent", border: "none", color: T.textMuted, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" };
