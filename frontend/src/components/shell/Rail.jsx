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
  { id: "recipes",  icon: "recipes",  label: "Recipes" },
  { id: "theses",   icon: "theses",   label: "Theses" },
];

function RailItem({ id, icon, label, active, accent, onSelect }) {
  const on = active === id;
  return (
    <button type="button" className="rail-btn" onClick={() => onSelect?.(id)} title={label} aria-current={on ? "page" : undefined} style={{
      position: "relative", width: 52, margin: "0 auto", padding: "9px 0 7px", border: "none", borderRadius: 10, cursor: "pointer",
      background: on ? rgba(accent, 0.14) : "transparent",
      color: on ? T.text : T.textSub, display: "flex", flexDirection: "column", alignItems: "center", gap: 4,
      fontFamily: FONT_UI, fontSize: 10.5, fontWeight: on ? 500 : 400, transition: "background .15s, color .15s",
    }}>
      {on && <span aria-hidden style={{ position: "absolute", left: -6, top: "24%", bottom: "24%", width: 2.5, borderRadius: 2, background: accent }} />}
      <Icon name={icon} size={18} color={on ? accent : "currentColor"} />
      <span>{label}</span>
    </button>
  );
}

/** Left rail: the one navigation for the HUD. */
export default function Rail({ active, accent, onSelect, onPower }) {
  return (
    <nav aria-label="Primary navigation" style={{
      position: "fixed", top: 0, left: 0, bottom: 0, width: 64, zIndex: 110,
      background: "rgba(6,9,19,0.72)", backdropFilter: T.blur, borderRight: `1px solid ${T.borderSub}`,
      display: "flex", flexDirection: "column", gap: 3,
    }}>
      <div style={{ height: 48, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 4 }}>
        <Icon name="logo" size={18} color={accent} stroke={2} />
      </div>
      {ITEMS.map(i => <RailItem key={i.id} {...i} active={active} accent={accent} onSelect={onSelect} />)}
      <div style={{ flex: 1 }} />
      <RailItem id="settings" icon="settings" label="Settings" active={active} accent={accent} onSelect={onSelect} />
      <button type="button" className="ui-icon-btn" onClick={onPower} title="Shut down NEXT" aria-label="Shut down NEXT"
        style={{ width: 38, height: 34, margin: "4px auto 12px", borderRadius: 9, border: "none", background: "transparent", color: T.textMuted, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Icon name="power" size={16} />
      </button>
    </nav>
  );
}
