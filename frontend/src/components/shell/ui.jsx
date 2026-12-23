import { T, FONT_UI } from "../../theme";
import Icon from "./Icon";

/** Shared building blocks so every page uses the same quiet style as the home screen. */

/** A floating panel: title, optional close button, content. */
export function Panel({ title, onClose, actions, children, style = {}, bodyStyle = {} }) {
  return (
    <section style={{
      display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden", fontFamily: FONT_UI,
      background: "rgba(12,16,30,0.92)", backdropFilter: T.blur, border: `1px solid ${T.border}`, borderRadius: T.radius,
      boxShadow: "0 18px 50px rgba(0,0,0,0.45)", ...style,
    }}>
      <header style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 12px 0 16px", flexShrink: 0 }}>
        <h2 style={{ flex: 1, margin: 0, fontSize: 13, fontWeight: 500, color: T.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</h2>
        {actions}
        {onClose && <IconButton icon="close" title="Close" onClick={onClose} />}
      </header>
      <div style={{ padding: "12px 16px 16px", overflow: "auto", minHeight: 0, flex: 1, ...bodyStyle }}>{children}</div>
    </section>
  );
}

export function IconButton({ icon, title, onClick, size = 14 }) {
  return (
    <button onClick={onClick} title={title} aria-label={title} style={{ width: 26, height: 26, flex: "none", borderRadius: 7, border: "none", background: "transparent",
      color: T.textMuted, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <Icon name={icon} size={size} />
    </button>
  );
}

/** Text button. `primary` is the one main action on a panel. */
export function Button({ primary, children, style = {}, ...rest }) {
  const off = rest.disabled;
  return (
    <button {...rest} style={{
      padding: "7px 14px", borderRadius: 9, border: "none", fontFamily: FONT_UI, fontSize: 12.5, fontWeight: 500,
      cursor: off ? "default" : "pointer", opacity: off ? 0.45 : 1,
      background: primary ? T.text : "rgba(255,255,255,0.06)", color: primary ? "#05070f" : T.text, ...style,
    }}>{children}</button>
  );
}

export const inputStyle = {
  width: "100%", padding: "9px 12px", borderRadius: 9, outline: "none", fontFamily: FONT_UI, fontSize: 13,
  background: "rgba(255,255,255,0.04)", border: `1px solid ${T.border}`, color: T.text,
};
