import { useRef } from "react";
import { T, FONT_UI, rgba } from "../../theme";
import Icon from "./Icon";

/** Bottom bar: one place to talk to NEXT (mic + message), with a few view toggles on the right. */
export default function NavBar({ accent, status, onMic, onInterrupt, value, onChange, onSubmit, busy, utilities = [] }) {
  const input = useRef(null);
  const speaking = status === "SPEAKING", listening = status === "LISTENING";
  const live = speaking || listening;
  return (
    <div style={{ position: "fixed", left: 64, right: 0, bottom: 0, height: 72, zIndex: 90, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 16px", pointerEvents: "none", fontFamily: FONT_UI }}>
      <form onSubmit={e => { e.preventDefault(); if (!busy && value.trim()) onSubmit?.(); }} onClick={() => input.current?.focus()}
        style={{ pointerEvents: "auto", width: "min(640px, calc(100% - 400px))", minWidth: 260, height: 46, display: "flex", alignItems: "center", gap: 8, padding: "0 6px 0 6px", borderRadius: 23,
          background: "rgba(14,18,34,0.82)", backdropFilter: T.blur, border: `1px solid ${T.border}`, boxShadow: "0 10px 30px rgba(0,0,0,0.35)", cursor: "text" }}>
        <button type="button" onClick={e => { e.stopPropagation(); speaking ? onInterrupt() : onMic(); }} title={speaking ? "Stop speaking" : listening ? "Stop listening" : "Speak"}
          style={{ width: 34, height: 34, borderRadius: "50%", border: "none", flex: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
            background: live ? accent : rgba(accent, 0.14), color: live ? "#05070f" : accent, transition: "background .2s" }}>
          <Icon name={speaking ? "stop" : "mic"} size={17} stroke={1.9} />
        </button>
        <input ref={input} value={value} onChange={e => onChange(e.target.value)} disabled={busy || listening} aria-label="Message NEXT"
          placeholder={listening ? "Listening…" : busy ? "Working…" : "Ask NEXT anything"}
          style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", color: T.text, fontFamily: FONT_UI, fontSize: 14, caretColor: accent }} />
        <button type="submit" disabled={busy || !value.trim()} title="Send" style={{ width: 34, height: 34, borderRadius: "50%", border: "none", flex: "none", display: "flex", alignItems: "center", justifyContent: "center",
          background: value.trim() && !busy ? T.text : "rgba(255,255,255,0.06)", color: value.trim() && !busy ? "#05070f" : T.textMuted, cursor: value.trim() && !busy ? "pointer" : "default", transition: "background .2s" }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
        </button>
      </form>
      <div style={{ pointerEvents: "auto", position: "absolute", right: 16, display: "flex", gap: 2 }}>
        {utilities.map(u => (
          <button key={u.id} onClick={u.onClick} title={u.label} aria-pressed={!!u.active} style={{ width: 32, height: 32, borderRadius: 8, border: "none",
            background: u.active ? rgba(u.color || accent, 0.14) : "transparent", color: u.active ? (u.color || accent) : T.textMuted, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name={u.icon} size={16} />
          </button>
        ))}
      </div>
    </div>
  );
}
