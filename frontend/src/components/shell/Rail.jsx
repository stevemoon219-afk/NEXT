import { T, FONT_UI, rgba } from "../../theme";
import Icon from "./Icon";

const ITEMS = [
  { id: "home",     icon: "activity", label: "Activity" },
  { id: "insights", icon: "insights", label: "Insights" },
  { id: "content",  icon: "content",  label: "Content Gen" },
  { id: "settings", icon: "settings", label: "Settings" },
];

/** Left icon rail — primary sections + utility icons at the bottom. */
export default function Rail({ active, accent, onSelect, onBoard, onHelp, onPower }) {
  const Item = ({ id, icon, label, small }) => {
    const on = active === id;
    return (
      <button onClick={() => onSelect?.(id)} title={label} style={{
        width: "100%", padding: small ? "10px 0" : "12px 0 10px", border: "none", cursor: "pointer",
        background: on ? rgba(accent, 0.12) : "transparent",
        borderLeft: `2px solid ${on ? accent : "transparent"}`,
        color: on ? accent : T.textSub, display: "flex", flexDirection: "column", alignItems: "center", gap: 5,
        fontFamily: FONT_UI, fontSize: 9.5, letterSpacing: "0.01em", transition: "all .15s",
      }}>
        <Icon name={icon} size={small ? 17 : 19} />
        {!small && <span>{label}</span>}
      </button>
    );
  };
  return (
    <div style={{
      position: "fixed", top: 0, left: 0, bottom: 0, width: 58, zIndex: 110,
      background: "rgba(6,9,20,0.85)", backdropFilter: T.blur, borderRight: `1px solid ${T.borderSub}`,
      display: "flex", flexDirection: "column", alignItems: "stretch",
    }}>
      <div style={{ height: 44, display: "flex", alignItems: "center", justifyContent: "center", borderBottom: `1px solid ${T.borderSub}` }}>
        <div style={{ width: 28, height: 28, borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center",
          background: rgba(accent, 0.12), border: `1px solid ${rgba(accent, 0.35)}`, boxShadow: `0 0 16px ${rgba(accent, 0.25)}` }}>
          <Icon name="logo" size={16} color={accent} stroke={2} />
        </div>
      </div>
      <div style={{ paddingTop: 6 }}>{ITEMS.map(i => <Item key={i.id} {...i} />)}</div>
      <div style={{ flex: 1 }} />
      <div style={{ borderTop: `1px solid ${T.borderSub}`, paddingBottom: 6 }}>
        <button onClick={onBoard} title="Whiteboard" style={util}><Icon name="board" size={17} /></button>
        <button onClick={onHelp} title="Help" style={util}><Icon name="help" size={17} /><span style={{ position: "absolute", top: 8, right: 16, width: 5, height: 5, borderRadius: "50%", background: T.red }} /></button>
        <button onClick={onPower} title="Shut down NEXT" style={{ ...util, color: rgba(T.red, 0.7) }}><Icon name="power" size={17} /></button>
      </div>
    </div>
  );
}
const util = { position: "relative", width: "100%", padding: "10px 0", border: "none", background: "transparent", color: T.textSub, cursor: "pointer", display: "flex", justifyContent: "center" };
