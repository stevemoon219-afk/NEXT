import { useMemo, useEffect, useRef } from "react";
import { T, FONT_MONO, FONT_UI, rgba, fmtClock } from "../../theme";
import Card from "./Card";
import Icon from "./Icon";

const SERIES = [T.blue, T.purple, T.green, T.orange, T.cyan, T.red];

/** Donut of tool / mode usage this session, plus machine vitals. */
export function InsightsCard({ toolLog, metrics, log, accent, onOpen }) {
  const slices = useMemo(() => {
    const counts = {};
    toolLog.forEach(t => { counts[t.tool] = (counts[t.tool] || 0) + 1; });
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (!entries.length) return [["voice", Math.max(1, log.filter(m => m.role === "user").length)], ["replies", Math.max(1, log.filter(m => m.role === "assistant").length)]];
    return entries;
  }, [toolLog, log]);
  const total = slices.reduce((s, [, v]) => s + v, 0);
  const R = 34, C = 2 * Math.PI * R;
  const offsets = slices.reduce((arr, [, v]) => [...arr, (arr[arr.length - 1] || 0) + v / total * C], [0]);
  return (
    <Card title="User insights graph" onMore={onOpen} style={{ flex: "0 0 auto" }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 96px 1fr", alignItems: "center", gap: 6 }}>
        <div style={{ fontFamily: FONT_UI, fontSize: 10, color: T.textSub, lineHeight: 1.5 }}>
          {slices.map(([k, v], i) => (
            <div key={k} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <i style={{ width: 6, height: 6, borderRadius: 2, background: SERIES[i % SERIES.length] }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{k}</span>
              <span style={{ marginLeft: "auto", fontFamily: FONT_MONO }}>{Math.round(v / total * 100)}%</span>
            </div>
          ))}
        </div>
        <svg viewBox="0 0 96 96" width="96" height="96" style={{ filter: `drop-shadow(0 0 10px ${rgba(accent, 0.35)})` }}>
          <circle cx="48" cy="48" r={R} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="12" />
          {slices.map(([k, v], i) => {
            const len = v / total * C, off = offsets[i];
            return <circle key={k} cx="48" cy="48" r={R} fill="none" stroke={SERIES[i % SERIES.length]} strokeWidth="12"
              strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 48 48)" />;
          })}
          <circle cx="48" cy="48" r="22" fill="rgba(6,9,20,0.9)" />
          <text x="48" y="52" textAnchor="middle" fontSize="11" fontFamily="Inter,sans-serif" fill={T.text}>{total}</text>
        </svg>
        <div style={{ fontFamily: FONT_MONO, fontSize: 9.5, color: T.textSub, lineHeight: 1.7 }}>
          {[["CPU", metrics.cpu], ["MEM", metrics.mem], ["NET", metrics.net]].map(([k, v]) => (
            <div key={k}>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>{k}</span><span style={{ color: v > 85 ? T.red : T.text }}>{Math.round(v)}%</span></div>
              <div style={{ height: 2, background: "rgba(255,255,255,0.06)", borderRadius: 1 }}><div style={{ width: `${v}%`, height: "100%", background: `linear-gradient(90deg, ${rgba(accent, 0.4)}, ${accent})`, transition: "width .5s" }} /></div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

export function TasksCard({ blocks = [], conflicts = [], onOpen, onToggle }) {
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const toMin = s => { const [h, m] = (s || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
  return (
    <Card title="Active tasks" onMore={onOpen} style={{ flex: "1 1 120px" }}>
      {blocks.length === 0 && <div style={{ fontSize: 11.5, color: T.textMuted, fontFamily: FONT_UI }}>No blocks scheduled today. Ask NEXT to plan your day, or open Task Assistant.</div>}
      {blocks.slice(0, 6).map(b => {
        const done = toMin(b.end) < nowMin, live = !done && toMin(b.start) <= nowMin;
        return (
          <div key={b.id} onClick={() => onToggle?.(b)} style={{ display: "flex", alignItems: "center", gap: 9, padding: "6px 0", borderBottom: `1px solid ${T.borderSub}`, fontFamily: FONT_UI, fontSize: 11.5, cursor: "pointer" }}>
            <Icon name={done ? "check" : "circle"} size={15} color={done ? T.green : live ? b.color || T.blue : T.textSub} />
            <span style={{ flex: 1, color: done ? T.textSub : T.text, textDecoration: done ? "line-through" : "none" }}>{b.label}</span>
            <span style={{ fontFamily: FONT_MONO, fontSize: 9.5, color: live ? b.color || T.blue : T.textMuted }}>{b.start}–{b.end}</span>
          </div>
        );
      })}
      {conflicts.length > 0 && <div style={{ marginTop: 6, fontSize: 10, color: T.orange }}>⚠ {conflicts.length} conflict{conflicts.length > 1 ? "s" : ""}</div>}
    </Card>
  );
}

export function ActivityCard({ toolLog, research, onOpen }) {
  const items = toolLog.slice(0, 6);
  return (
    <Card title="Activity log" onMore={onOpen} style={{ flex: "1 1 120px" }}>
      {research?.status === "active" && <div style={{ fontSize: 11, color: T.purple, marginBottom: 6, fontFamily: FONT_UI }}>◈ Researching: {research.topic} · {research.total_nodes} nodes</div>}
      {items.length === 0 && !research?.topic && <div style={{ fontSize: 11.5, color: T.textMuted, fontFamily: FONT_UI }}>Tool calls, searches and lookups will appear here.</div>}
      {items.map((t, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "56px 8px 1fr", gap: 8, marginBottom: 8, fontFamily: FONT_UI, fontSize: 11.5, lineHeight: 1.4 }}>
          <span style={{ fontFamily: FONT_MONO, fontSize: 10.5, color: T.textSub }}>{t.ts ? fmtClock(new Date(t.ts)) : "—"}</span>
          <span style={{ color: T.green }}>•</span>
          <span><span style={{ color: T.green }}>{t.tool}</span> <span style={{ color: T.textSub }}>{(t.out || "").replace(/\s+/g, " ").slice(0, 90)}</span></span>
        </div>
      ))}
    </Card>
  );
}

/** Command console: the text input plus live thinking / reply stream. */
export function ConsoleCard({ accent, value, onChange, onSubmit, busy, listening, transcript, thought, response, lastCommand, runInfo, onClose }) {
  const ref = useRef(null);
  const bodyRef = useRef(null);
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight; }, [thought, response, transcript]);
  return (
    <Card title="Command console" onClose={onClose} accent={accent} style={{ flex: "1 1 170px" }} bodyStyle={{ display: "flex", flexDirection: "column", padding: 0 }}>
      <div ref={bodyRef} onClick={() => ref.current?.focus()} style={{ flex: 1, overflow: "auto", padding: "10px 12px 4px", fontFamily: FONT_MONO, fontSize: 11.5, lineHeight: 1.55, whiteSpace: "pre-wrap", wordBreak: "break-word", cursor: "text" }}>
        {lastCommand && <div style={{ color: T.textSub }}><span style={{ color: accent }}>❯</span> {lastCommand}</div>}
        {thought && <div style={{ color: rgba(T.orange, 0.8) }}>{"<thinking"}{runInfo?.effort ? ` effort="${runInfo.effort}"` : ""}{">"}{"\n"}{thought.slice(-700)}{"\n</thinking>"}</div>}
        {response && <div style={{ color: T.green }}>{response}</div>}
        {listening && <div style={{ color: T.green, opacity: 0.85 }}>🎙 {transcript || "listening…"}</div>}
        {!lastCommand && !thought && !response && !listening && <div style={{ color: T.textMuted }}>{"<next_assistant_interface>"}{"\n"}  Type a command, or press the mic and speak.{"\n"}  Try: "think it through: …", "map of Tokyo", "build me a timer".{"\n"}{"</next_assistant_interface>"}</div>}
      </div>
      <form onSubmit={e => { e.preventDefault(); onSubmit?.(); }} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px 10px", borderTop: `1px solid ${T.borderSub}` }}>
        <span style={{ color: accent, fontFamily: FONT_MONO, fontSize: 13 }}>&gt;</span>
        <input ref={ref} value={value} onChange={e => onChange?.(e.target.value)} disabled={busy || listening} placeholder={busy ? "working…" : "command…"}
          style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: T.text, fontFamily: FONT_MONO, fontSize: 12, caretColor: accent }} />
        <span style={{ width: 7, height: 14, background: accent, opacity: busy ? 0.3 : 0.85, animation: "n-blink 1s steps(2) infinite" }} />
      </form>
    </Card>
  );
}
