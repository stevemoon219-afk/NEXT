import { useMemo, useEffect, useState } from "react";
import { API } from "../../api";
import { T, FONT_MONO, FONT_UI, rgba, fmtClock } from "../../theme";
import Card from "./Card";

// ── tiny syntax highlighter (keywords / strings / comments) ─────────────
const KW = /\b(export|import|from|class|const|let|var|function|return|if|else|for|while|new|async|await|def|self|true|false|null|None|True|False)\b/g;
function highlight(code, accent) {
  const parts = [];
  const re = /(\/\/.*|#.*)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g;
  let last = 0, m, k = 0;
  const pushPlain = txt => {
    let l = 0, mm; KW.lastIndex = 0;
    while ((mm = KW.exec(txt))) { parts.push(txt.slice(l, mm.index)); parts.push(<span key={k++} style={{ color: accent }}>{mm[0]}</span>); l = mm.index + mm[0].length; }
    parts.push(txt.slice(l));
  };
  while ((m = re.exec(code))) {
    pushPlain(code.slice(last, m.index));
    parts.push(<span key={k++} style={{ color: m[1] ? T.textMuted : T.orange, fontStyle: m[1] ? "italic" : "normal" }}>{m[0]}</span>);
    last = m.index + m[0].length;
  }
  pushPlain(code.slice(last));
  return parts;
}

function lastCodeBlock(log) {
  for (let i = log.length - 1; i >= 0; i--) {
    const m = log[i].role === "assistant" && log[i].content.match(/```(\w+)?\n([\s\S]*?)```/);
    if (m) return { lang: m[1] || "", code: m[2].trimEnd() };
  }
  return null;
}

const SAMPLE = { lang: "js", code: `export class Next {\n  const core = assistant("interaction-core")\n  if (projects.length === 0) {\n    core.listen("voice", "text")\n  }\n  return core\n}` };

export function SnippetCard({ log, accent, onOpen }) {
  const block = useMemo(() => lastCodeBlock(log), [log]);
  const b = block || SAMPLE;
  return (
    <Card title={block ? `Latest code · ${b.lang || "text"}` : "Project code snippet"} onMore={onOpen} style={{ flex: "0 0 auto", maxHeight: 200 }}>
      <pre style={{ margin: 0, fontFamily: FONT_MONO, fontSize: 11.5, lineHeight: 1.55, color: T.green, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
        {highlight(b.code.split("\n").slice(0, 12).join("\n"), accent)}
      </pre>
    </Card>
  );
}

export function SessionCard({ log, onOpen }) {
  const items = log.slice(-6);
  return (
    <Card title="Session summary" onMore={onOpen} style={{ flex: "1 1 160px" }}>
      {items.length === 0 && <div style={{ fontSize: 11.5, color: T.textMuted }}>Nothing yet. Speak or type a command to begin.</div>}
      {items.map((m, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "56px 8px 1fr", gap: 8, marginBottom: 9, fontFamily: FONT_UI, fontSize: 11.5, lineHeight: 1.45 }}>
          <span style={{ fontFamily: FONT_MONO, color: T.textSub, fontSize: 10.5 }}>{m.ts ? fmtClock(new Date(m.ts)) : "—"}</span>
          <span style={{ color: m.role === "user" ? T.blue : T.green }}>•</span>
          <span style={{ color: T.text }}>
            <span style={{ color: T.textSub, fontSize: 10, letterSpacing: "0.08em", marginRight: 6 }}>{m.role === "user" ? "YOU" : "NEXT"}</span>
            {m.content.replace(/```[\s\S]*?```/g, "[code]").slice(0, 110)}{m.content.length > 110 ? "…" : ""}
          </span>
        </div>
      ))}
    </Card>
  );
}

const FALLBACK = { nodes: [{ id: "NEXT", name: "NEXT" }, { id: "Memory", name: "Memory" }, { id: "Tools", name: "Tools" }, { id: "Research", name: "Research" }, { id: "Schedule", name: "Schedule" }, { id: "Learning", name: "Learning" }, { id: "Vision", name: "Vision" }, { id: "Voice", name: "Voice" }],
                   links: [["NEXT","Memory"],["NEXT","Tools"],["NEXT","Research"],["NEXT","Schedule"],["NEXT","Learning"],["NEXT","Vision"],["NEXT","Voice"]].map(([s, t]) => ({ source: s, target: t })) };

/** Pick the best-connected vault note and its neighbours for the preview. */
function hubView(g) {
  if (!g?.nodes?.length) return { hub: FALLBACK.nodes[0], others: FALLBACK.nodes.slice(1) };
  const byId = Object.fromEntries(g.nodes.map(n => [n.id, n]));
  const notes = g.nodes.filter(n => n.kind !== "folder");
  const hub = [...notes].sort((a, b) => (b.degree || 0) - (a.degree || 0))[0] || g.nodes[0];
  const nbr = new Set();
  g.links.forEach(l => { const s = typeof l.source === "object" ? l.source.id : l.source, t = typeof l.target === "object" ? l.target.id : l.target; if (s === hub.id) nbr.add(t); if (t === hub.id) nbr.add(s); });
  let others = [...nbr].map(id => byId[id]).filter(Boolean);
  others = others.filter(n => n.kind !== "folder");
  if (!others.length) others = notes.filter(n => n.id !== hub.id).slice(0, 10);
  return { hub, others };
}

export function IdeaMapCard({ accent, onOpen }) {
  const [g, setG] = useState(null);
  useEffect(() => { let dead = false; fetch(`${API}/vault/graph`).then(r => r.json()).then(d => { if (!dead) setG(d); }).catch(() => {}); return () => { dead = true; }; }, []);
  const { hub, others: all } = useMemo(() => hubView(g), [g]);
  const others = all.slice(0, 12);
  const left = others.filter((_, i) => i % 2 === 0), right = others.filter((_, i) => i % 2 === 1);
  const W = 360, H = 170, cx = W / 2, cy = H / 2;
  const col = (list, x, anchor) => list.map((n, i) => {
    const y = 18 + (i + 0.5) * ((H - 36) / list.length);
    const label = (n.name || n.label || n.id).slice(0, 18);
    const w = label.length * 5.6 + 14;
    return (
      <g key={n.id}>
        <path d={`M${cx} ${cy} C ${(cx + x) / 2} ${cy}, ${(cx + x) / 2} ${y}, ${x} ${y}`} fill="none" stroke={rgba(accent, 0.35)} strokeWidth="1" />
        <rect x={anchor === "end" ? x - w : x} y={y - 8} width={w} height={16} rx="8" fill="rgba(10,14,28,0.9)" stroke={rgba(accent, 0.3)} />
        <text x={anchor === "end" ? x - w / 2 : x + w / 2} y={y + 3.5} textAnchor="middle" fontSize="8.5" fontFamily="Inter,sans-serif" fill={T.textSub}>{label}</text>
      </g>
    );
  });
  return (
    <Card title={g?.nodes?.length ? `Idea mapping · vault (${g.nodes.length} notes)` : "Idea mapping"} onMore={onOpen} style={{ flex: "1 1 190px" }} bodyStyle={{ padding: 6, cursor: "pointer" }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" preserveAspectRatio="xMidYMid meet" onClick={onOpen} style={{ display: "block" }}>
        {col(left, 96, "end")}
        {col(right, W - 96, "start")}
        <rect x={cx - 34} y={cy - 11} width={68} height={22} rx="4" fill={rgba(accent, 0.12)} stroke={accent} />
        <text x={cx} y={cy + 4} textAnchor="middle" fontSize="9.5" fontFamily="Inter,sans-serif" fill={T.text}>{(hub.name || hub.label || hub.id).slice(0, 12)}</text>
      </svg>
    </Card>
  );
}
