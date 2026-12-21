import { T, FONT_UI, rgba } from "../../theme";
import Icon from "./Icon";

// Every destination lives here, once. The bottom bar is only for talking to NEXT.
const ITEMS = [
  { id: "home",     icon: "home",     label: "Home" },
  { id: "canvas",   icon: "canvas",   label: "Canvas" },
  { id: "map3d",    icon: "map3d",    label: "Ideas" },
  { id: "content",  icon: "content",  label: "Content" },
  { id: "insights", icon: "insights", label: "Insights" },
  { id: "memory",   icon: "memory",   label: "Memory" },
  { id: "tasks",    icon: "tasks",    label: "Tasks" },
];

/** Left rail: the one navigation for the HUD. */
export default function Rail({ active, accent, onSelect, onPower }) {
  const Item = ({ id, icon, label }) => {
    const on = active === id;
    return (
      <button onClick={() => onSelect?.(id)} title={label} aria-current={on ? "page" : undefined} style={{
        position: "relative", width: 52, margin: "0 auto", padding: "9px 0 7px", border: "none", borderRadius: 10, cursor: "pointer",
        background: on ? rgba(accent, 0.12) : "transparent",
        color: on ? T.text : T.textSub, display: "flex", flexDirection: "column", alignItems: "center", gap: 4,
        fontFamily: FONT_UI, fontSize: 10, fontWeight: on ? 500 : 400, transition: "background .15s, color .15s",
      }}>
        <Icon name={icon} size={19} color={on ? accent : "currentColor"} />
        <span>{label}</span>
      </button>
    );
  };
  return (
    <nav style={{
      position: "fixed", top: 0, left: 0, bottom: 0, width: 64, zIndex: 110,
      background: "rgba(6,9,20,0.6)", backdropFilter: T.blur, borderRight: `1px solid ${T.borderSub}`,
      display: "flex", flexDirection: "column", gap: 2,
    }}>
      <div style={{ height: 48, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 6 }}>
        <Icon name="logo" size={18} color={accent} stroke={2} />
      </div>
      {ITEMS.map(i => <Item key={i.id} {...i} />)}
      <div style={{ flex: 1 }} />
      <Item id="settings" icon="settings" label="Settings" />
      <button onClick={onPower} title="Shut down NEXT" style={{ width: "100%", padding: "12px 0 14px", border: "none", background: "transparent", color: T.textMuted, cursor: "pointer", display: "flex", justifyContent: "center" }}>
        <Icon name="power" size={16} />
      </button>
    </nav>
  );
}
