import { useMemo, useEffect, useRef } from "react";
import { T, FONT_MONO, FONT_UI, rgba, fmtClock } from "../../theme";
import Card from "./Card";
import Icon from "./Icon";

const SERIES = [T.blue, T.purple, T.green, T.orange, T.cyan, T.red];

/** Donut of tool / mode usage this session, plus machine vitals. */
export function InsightsCard({ toolLog, log, onOpen }) {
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
    <Card title="Usage this session" onMore={onOpen} style={{ flex: "0 0 auto" }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 96px", alignItems: "center", gap: 6 }}>
        <div style={{ fontFamily: FONT_UI, fontSize: 11.5, color: T.textSub, lineHeight: 1.8 }}>
          {slices.map(([k, v], i) => (
            <div key={k} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <i style={{ width: 6, height: 6, borderRadius: 2, background: SERIES[i % SERIES.length] }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{k}</span>
              <span style={{ marginLeft: "auto", fontFamily: FONT_MONO }}>{Math.round(v / total * 100)}%</span>
            </div>
          ))}
        </div>
        <svg viewBox="0 0 96 96" width="96" height="96" >
          <circle cx="48" cy="48" r={R} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="12" />
          {slices.map(([k, v], i) => {
            const len = v / total * C, off = offsets[i];
            return <circle key={k} cx="48" cy="48" r={R} fill="none" stroke={SERIES[i % SERIES.length]} strokeWidth="12"
              strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 48 48)" />;
          })}
          <circle cx="48" cy="48" r="22" fill="rgba(6,9,20,0.9)" />
          <text x="48" y="52" textAnchor="middle" fontSize="11" fontFamily="Inter,sans-serif" fill={T.text}>{total}</text>
        </svg>
      </div>
    </Card>
  );
}

export function TasksCard({ blocks = [], conflicts = [], onOpen, onToggle }) {
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const toMin = s => { const [h, m] = (s || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
  return (
    <Card title="Today" onMore={onOpen} style={{ flex: "0 1 auto" }}>
      {blocks.length === 0 && <div style={{ fontSize: 12, color: T.textMuted, fontFamily: FONT_UI }}>Nothing planned. Ask NEXT to plan your day.</div>}
      {blocks.slice(0, 6).map(b => {
        const done = toMin(b.end) < nowMin, live = !done && toMin(b.start) <= nowMin;
        return (
          <div key={b.id} className="ui-row" onClick={() => onToggle?.(b)} style={{ display: "flex", alignItems: "center", gap: 9, padding: "7px 4px", borderRadius: 6, borderBottom: `1px solid ${T.borderSub}`, fontFamily: FONT_UI, fontSize: 12.5, cursor: "pointer" }}>
            <Icon name={done ? "check" : "circle"} size={15} color={done ? T.green : live ? b.color || T.blue : T.textSub} />
            <span style={{ flex: 1, color: done ? T.textSub : T.text, textDecoration: done ? "line-through" : "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.label}</span>
            <span style={{ fontFamily: FONT_MONO, fontSize: 10.5, color: live ? b.color || T.blue : T.textMuted, flexShrink: 0 }}>{b.start}–{b.end}</span>
          </div>
        );
      })}
      {conflicts.length > 0 && <div style={{ marginTop: 8, fontSize: 11.5, color: T.orange }}>{conflicts.length} conflict{conflicts.length > 1 ? "s" : ""}</div>}
    </Card>
  );
}

export function ActivityCard({ toolLog, research, onOpen }) {
  const items = toolLog.slice(0, 6);
  return (
    <Card title="Activity" onMore={onOpen} style={{ flex: "0 1 auto" }}>
      {research?.status === "active" && <div style={{ fontSize: 12, color: T.purple, marginBottom: 8, fontFamily: FONT_UI }}>Researching: {research.topic} · {research.total_nodes || 0} sources</div>}
      {items.length === 0 && !research?.topic && <div style={{ fontSize: 12, color: T.textMuted, fontFamily: FONT_UI }}>Tool calls, searches and lookups will appear here.</div>}
      {items.map((t, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "48px 8px 1fr", gap: 8, marginBottom: 8, fontFamily: FONT_UI, fontSize: 12, lineHeight: 1.45 }}>
          <span style={{ fontFamily: FONT_MONO, fontSize: 10.5, color: T.textMuted, paddingTop: 1 }}>{t.ts ? fmtClock(new Date(t.ts)) : "—"}</span>
          <span style={{ width: 5, height: 5, marginTop: 7, borderRadius: "50%", background: T.green }} />
          <span><span style={{ color: T.text }}>{t.tool}</span> <span style={{ color: T.textSub }}>{(t.out || "").replace(/\s+/g, " ").slice(0, 90)}</span></span>
        </div>
      ))}
    </Card>
  );
}

/** Live readout: what you asked, NEXT's thinking, and its reply as it streams. */
export function ConsoleCard({ accent, listening, transcript, thought, response, lastCommand, runInfo }) {
  const bodyRef = useRef(null);
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight; }, [thought, response, transcript]);
  const empty = !lastCommand && !thought && !response && !listening;
  return (
    <Card title="Live" style={{ flex: "1 1 170px" }} bodyStyle={{ padding: 0 }}>
      <div ref={bodyRef} style={{ height: "100%", overflow: "auto", padding: "4px 14px 12px", fontFamily: FONT_UI, fontSize: 12.5, lineHeight: 1.55, whiteSpace: "pre-wrap", wordBreak: "break-word", userSelect: "text" }}>
        {lastCommand && <div style={{ color: T.textSub, marginBottom: 6 }}>{lastCommand}</div>}
        {thought && <div style={{ color: rgba(T.orange, 0.8), fontSize: 11.5, borderLeft: `2px solid ${rgba(T.orange, 0.35)}`, paddingLeft: 9, margin: "6px 0" }}>{runInfo?.effort ? `Thinking · ${runInfo.effort}\n` : ""}{thought.slice(-700)}</div>}
        {response && <div style={{ color: T.text }}>{response}</div>}
        {listening && <div style={{ color: accent }}>{transcript || "Listening…"}</div>}
        {empty && <div style={{ color: T.textMuted }}>Replies and NEXT's thinking show up here.{"\n"}Try "think it through: …", "map of Tokyo" or "build me a timer".</div>}
      </div>
    </Card>
  );
}
