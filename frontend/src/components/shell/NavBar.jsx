import { T, FONT_UI, rgba } from "../../theme";
import Icon from "./Icon";

const TABS = [
  { id: "home",     label: "Daily Overview" },
  { id: "map3d",    label: "Idea Workspace" },
  { id: "content",  label: "Content Gen" },
  { id: "insights", label: "Insights" },
];
const MAIN = [
  { id: "home",     icon: "home",     label: "Home" },
  { id: "canvas",   icon: "canvas",   label: "Canvas" },
  { id: "content",  icon: "content",  label: "Content Gen" },
  { id: "insights", icon: "insights", label: "Insights" },
  { id: "memory",   icon: "memory",   label: "Memory" },
  { id: "tasks",    icon: "tasks",    label: "Task Assistant" },
];

/** Bottom navigation: tab strip + six primary destinations + voice / utility controls. */
export default function NavBar({ active, accent, status, onSelect, utilities = [], onMic, onInterrupt, input }) {
  const speaking = status === "SPEAKING", listening = status === "LISTENING";
  const micColor = speaking ? T.purple : listening ? T.green : T.textSub;
  return (
    <div style={{ position: "fixed", left: 58, right: 0, bottom: 0, zIndex: 90, display: "flex", flexDirection: "column", alignItems: "center", pointerEvents: "none", fontFamily: FONT_UI }}>
      <div style={{ pointerEvents: "auto", display: "flex", background: "rgba(6,9,20,0.75)", backdropFilter: T.blur, border: `1px solid ${T.borderSub}`, borderBottom: "none", borderRadius: "6px 6px 0 0" }}>
        {TABS.map(t => {
          const on = active === t.id;
          return <button key={t.id} onClick={() => onSelect(t.id)} style={{ padding: "6px 22px", border: "none", borderBottom: `2px solid ${on ? accent : "transparent"}`, background: on ? rgba(accent, 0.08) : "transparent", color: on ? T.text : T.textSub, fontSize: 12, cursor: "pointer", fontFamily: FONT_UI }}>{t.label}</button>;
        })}
      </div>
      <div style={{ pointerEvents: "auto", width: "100%", height: 62, display: "flex", alignItems: "center", justifyContent: "center", gap: 28, background: "rgba(6,9,20,0.85)", backdropFilter: T.blur, borderTop: `1px solid ${T.borderSub}`, position: "relative" }}>
        {/* left utilities */}
        <div style={{ position: "absolute", left: 16, display: "flex", alignItems: "center", gap: 6 }}>
          <button onClick={speaking ? onInterrupt : onMic} title={speaking ? "Interrupt" : listening ? "Stop listening" : "Speak"} style={{ width: 38, height: 38, borderRadius: 10, border: `1px solid ${rgba(micColor === T.textSub ? accent : micColor, 0.45)}`, background: rgba(micColor === T.textSub ? accent : micColor, 0.1), color: micColor === T.textSub ? accent : micColor, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: listening || speaking ? `0 0 16px ${rgba(micColor, 0.4)}` : "none", animation: listening ? "n-pulse 1.2s ease-in-out infinite" : "none" }}>
            <Icon name={speaking ? "stop" : "mic"} size={18} />
          </button>
          {input}
        </div>
        {MAIN.map(m => {
          const on = active === m.id;
          return (
            <button key={m.id} onClick={() => onSelect(m.id)} style={{ width: 84, border: "none", background: "transparent", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 4, color: on ? accent : T.textSub, fontSize: 10.5, fontFamily: FONT_UI }}>
              <span style={{ width: 30, height: 30, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", background: on ? rgba(accent, 0.14) : "transparent", boxShadow: on ? `0 0 14px ${rgba(accent, 0.35)}` : "none" }}>
                <Icon name={m.icon} size={19} />
              </span>
              {m.label}
            </button>
          );
        })}
        {/* right utilities */}
        <div style={{ position: "absolute", right: 16, display: "flex", gap: 4 }}>
          {utilities.map(u => (
            <button key={u.id} onClick={u.onClick} title={u.label} style={{ width: 32, height: 32, borderRadius: 8, border: `1px solid ${u.active ? rgba(u.color || accent, 0.5) : "transparent"}`, background: u.active ? rgba(u.color || accent, 0.12) : "transparent", color: u.active ? (u.color || accent) : T.textSub, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name={u.icon} size={16} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
