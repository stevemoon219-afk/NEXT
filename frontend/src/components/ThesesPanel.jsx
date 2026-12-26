/** Theses: start one, watch it, read it, argue with it. The finished paper is shown in the workspace panel. All text is drawn as text. */
import { useCallback, useEffect, useState } from "react";
import { API } from "../api";
import { T, FONT_UI, rgba, inputStyle } from "../theme";
import { Panel, Button } from "./shell/ui";
import WorkspacePanel from "./WorkspacePanel";

const small = { fontSize: 12, color: T.textSub, lineHeight: 1.5 };
const field = { ...inputStyle, padding: "8px 10px", fontSize: 12.5 };
const h3 = { fontSize: 14, fontWeight: 600, color: T.text, margin: "22px 0 6px" };
const p = { margin: "0 0 10px", fontSize: 14, lineHeight: 1.7, color: T.text };
const STATUS = {
  running: ["Running", T.blue], paused: ["Paused", T.orange], cancelled: ["Cancelled", T.textSub], survived: ["Survived", T.green],
  narrowed: ["Narrowed", T.cyan], failed: ["Failed", T.red], done: ["Analyzed", T.green],
};
const DIRECTION = { for: T.green, against: T.red, mixed: T.orange };
const READ = { full: "Full text read", part: "First part read", abstract: "Only the abstract read", unread: "Couldn’t be opened" };
const PART = { found: "What sources found", concluded: "What NEXT concluded", unknown: "What remains unknown" };
const MODES = { create: "NEXT writes", analyze: "Test a thesis", coach: "Coach me" };
const HELP = {
  create: "NEXT picks a question, researches both sides, attacks its own answer and writes the paper.",
  analyze: "Paste a thesis. NEXT checks its premises, logic and evidence.",
  coach: "For your own schoolwork. NEXT asks questions and criticizes; the argument and the words stay yours.",
};

async function call(path, method = "GET", body) {
  const r = await fetch(`${API}/api/thesis${path}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || `Error ${r.status}`), { school: d.school });
  return d;
}
const money = v => `$${(v || 0).toFixed(2)}`;
const web = url => (/^https?:\/\//.test(url || "") ? url : undefined);

/** Evidence IDs as buttons. */
function Cites({ ids, onPick, picked }) {
  return ids.map(i => (
    <button key={i} type="button" onClick={() => onPick(i)} aria-pressed={picked === i} title="Show this evidence" style={{
      margin: "0 0 0 4px", padding: "1px 6px", borderRadius: 6, border: "none", cursor: "pointer", fontFamily: FONT_UI, fontSize: 11,
      background: picked === i ? rgba(T.blue, 0.45) : rgba(T.blue, 0.18), color: T.text,
    }}>{i}</button>
  ));
}

function Source({ s }) {
  return (
    <span>
      {web(s.url) ? <a href={s.url} target="_blank" rel="noreferrer" style={{ color: T.cyan }}>{s.title}</a> : s.title}
      <span style={{ color: T.textSub }}> {[s.authors, s.year, s.journal].filter(Boolean).join(", ")}. {READ[s.read_level]}.{s.retracted ? " Retracted." : ""}</span>
      {s.note && <span style={{ color: T.orange }}> {s.note}</span>}
    </span>
  );
}

function EvidenceCard({ d, id, onClose }) {
  const e = d.evidence.find(x => x.id === id), s = e && d.sources.find(x => x.id === e.source_id);
  if (!e || !s) return null;
  return (
    <aside aria-label={`Evidence ${id}`} style={{ flexShrink: 0, maxHeight: "42%", overflow: "auto", padding: "12px 18px", borderTop: `1px solid ${T.border}`, background: "#0f1426", fontSize: 13, lineHeight: 1.55, color: T.text }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 6 }}>
        <strong>{e.id}</strong>
        <span style={{ color: DIRECTION[e.direction] }}>{e.direction} {e.rival_id}, {e.strength}</span>
        <span style={{ flex: 1 }} />
        <Button onClick={onClose} style={{ padding: "4px 10px" }}>Close</Button>
      </div>
      <div>{e.finding}</div>
      <blockquote style={{ margin: "8px 0", padding: "2px 0 2px 12px", borderLeft: `2px solid ${T.blue}`, color: T.textSub }}>{e.quote}</blockquote>
      <div style={small}>Limits: {e.limits}</div>
      <div style={{ marginTop: 6 }}><Source s={s} /></div>
    </aside>
  );
}

const Sentences = ({ list, ...c }) => <p style={p}>{list.map((s, i) => <span key={i}>{s.text}<Cites ids={s.evidence} {...c} /> </span>)}</p>;
const List = ({ items }) => <ul style={{ ...p, paddingLeft: 20 }}>{items.map((x, i) => <li key={i} style={{ marginBottom: 4 }}>{x}</li>)}</ul>;
const Box = ({ title, children, color = T.border }) => (
  <div style={{ border: `1px solid ${color === T.border ? color : rgba(color, 0.4)}`, borderRadius: 10, padding: "10px 14px", marginBottom: 10, fontSize: 13.5, lineHeight: 1.6, color: T.text }}>
    {title && <div style={{ ...small, marginBottom: 3 }}>{title}</div>}{children}
  </div>
);

function Paper({ d, c }) {
  const t = d.paper;
  return <>
    <p style={small}>Written by NEXT, version {d.version}. {t.words.toLocaleString()} words.{t.cut ? ` ${t.cut} sentences without evidence were cut.` : ""}</p>
    <h2 style={{ fontSize: 21, lineHeight: 1.3, margin: "0 0 12px", color: T.text }}>{t.title}</h2>
    <Box title="Thesis" color={T.blue}>{d.claim}<div style={{ ...small, marginTop: 6 }}>{d.scope}</div></Box>
    {d.confidence && <Box title={`Confidence: ${d.confidence.level}`}><List items={d.confidence.reasons} /></Box>}
    {t.sections.map((s, i) => <section key={i}><h3 style={h3}>{s.heading}</h3>{PART[s.part] && <div style={{ ...small, marginBottom: 6 }}>{PART[s.part]}</div>}<Sentences list={s.sentences} {...c} /></section>)}
    <h3 style={h3}>Is it new?</h3><p style={p}>{d.originality}</p>
  </>;
}

function ArgumentMap({ d, c }) {
  const steps = d.case?.argument || [];
  return <>
    <Box title="Claim T0" color={T.blue}>{d.claim}</Box>
    <div style={{ marginLeft: 16, paddingLeft: 16, borderLeft: `2px solid ${rgba(T.blue, 0.35)}` }}>
      {steps.map(s => <Box key={s.id} title={`${s.id}: ${s.kind === "found" ? "sources found" : "NEXT concluded"}`} color={s.kind === "found" ? T.green : T.purple}>{s.text}<Cites ids={s.evidence} {...c} /></Box>)}
      <Box title="Evidence against the claim" color={T.red}>{d.case?.against?.length ? <Cites ids={d.case.against} {...c} /> : "None in the table."}</Box>
    </div>
    <h3 style={h3}>The answers compared, with tests written before the research</h3>
    {d.rivals.map(r => <Box key={r.id} title={r.chosen ? `${r.id}, chosen` : r.id}>{r.claim}<div style={{ ...small, marginTop: 6 }}>Weakened by: {r.weakened_if}<br />Given up if: {r.abandoned_if}</div></Box>)}
  </>;
}

function Evidence({ d, c }) {
  return <>
    <p style={small}>{d.evidence.length} rows. {d.dropped || 0} more were thrown away because their quote wasn’t in the text or didn’t fit a claim.</p>
    {d.evidence.map(e => <Box key={e.id} title={`${e.id}: ${e.direction} ${e.rival_id}, ${e.strength}`} color={DIRECTION[e.direction]}>{e.finding}<Cites ids={[e.id]} {...c} /></Box>)}
    <h3 style={h3}>Sources</h3>
    <ul style={{ ...p, paddingLeft: 20, fontSize: 13 }}>{d.sources.map(s => <li key={s.id} style={{ marginBottom: 6 }}><strong>{s.id}</strong> <Source s={s} /></li>)}</ul>
    <h3 style={h3}>Searches</h3>
    <ul style={{ ...p, paddingLeft: 20, fontSize: 13 }}>{(d.queries || []).filter(q => "hits" in q || q.failed).map((q, i) => <li key={i}>{q.side} {q.claim}: “{q.q}” <span style={{ color: T.textSub }}>{q.failed || `${q.new} new`}</span></li>)}</ul>
  </>;
}

function Critic({ d }) {
  return <>
    {d.objections.map(o => <Box key={o.id} title={`${o.id} on ${o.claim_ref}, ${o.severity}, raised by ${o.raised_by === "steve" ? "you" : "the critic"}`} color={o.outcome === "accepted" ? T.green : o.outcome === "answered" ? T.border : T.orange}>
      <div style={{ whiteSpace: "pre-wrap" }}>{o.problem}</div><div style={{ marginTop: 8 }}><strong>{o.outcome === "accepted" ? "Accepted" : o.outcome === "answered" ? "Answered" : "Open"}.</strong> {o.answer}</div></Box>)}
    <h3 style={h3}>What changed</h3>
    {d.changes?.length ? d.changes.map((x, i) => <Box key={i} title={`Version ${x.version}, because of ${x.by === "Steve" ? "you" : x.by}`}>{x.why}<div style={{ ...small, marginTop: 6 }}>Before: {x.from}<br />After: {x.to || "given up"}</div></Box>) : <p style={p}>Nothing.</p>}
  </>;
}

function Challenge({ d, act, busy }) {
  const [text, setText] = useState("");
  return <>
    <p style={p}>NEXT suggests these three questions:</p>
    <ol style={{ ...p, paddingLeft: 20 }}>{d.paper.questions.map((q, i) => <li key={i} style={{ marginBottom: 6 }}>{q}</li>)}</ol>
    <Button primary disabled={busy} onClick={() => act(async () => { await call(`/${d.id}/debate`, "POST"); return "The debate is open in the tutor."; })}>Debate it with NEXT</Button>
    <h3 style={h3}>Or write one objection</h3>
    <textarea aria-label="Your objection" value={text} onChange={e => setText(e.target.value)} rows={4} maxLength={4000} style={{ ...field, resize: "vertical" }} />
    <p style={small}>If it holds, the thesis gets a new version that credits you. This uses the same budget.</p>
    <Button disabled={busy || text.trim().length < 10} onClick={() => act(async () => { await call(`/${d.id}/challenge`, "POST", { text }); return ""; })}>Challenge this</Button>
  </>;
}

function Analysis({ d, c }) {
  const v = d.verdict, checks = Object.fromEntries(v.checks.map(x => [x.premise, x]));
  const color = { true: T.green, false: T.red, disputed: T.orange };
  return <>
    <Box title={`Verdict: ${v.verdict}`} color={v.verdict === "strong" ? T.green : v.verdict === "refuted" ? T.red : T.orange}>{d.map.claim}</Box>
    <h3 style={h3}>Premises</h3>
    {d.map.premises.map(x => <Box key={x.id} title={`${x.id}${x.hidden ? ", not said in the text" : ""}: ${checks[x.id].verdict}`} color={color[checks[x.id].verdict]}>{x.claim}<div style={{ ...small, marginTop: 6 }}>{checks[x.id].why}<Cites ids={checks[x.id].evidence} {...c} /></div></Box>)}
    <h3 style={h3}>Does the conclusion follow?</h3><p style={p}>{v.follows ? "Yes." : "No."} {v.logic}</p>
    <h3 style={h3}>Strongest counterargument</h3><p style={p}>{v.counter}</p>
    <h3 style={h3}>Other explanations</h3><List items={v.rivals} />
    <h3 style={h3}>Weakest link</h3><p style={p}>{v.weakest}</p><p style={p}><strong>Repair:</strong> {v.repair}</p>
    <h3 style={h3}>Scores</h3>
    {Object.entries(v.scores).map(([k, x]) => <Box key={k} title={`${k}: ${x.score} of 4`}>{x.why}</Box>)}
    <h3 style={h3}>Think about next</h3><List items={v.questions} />
  </>;
}

function Finished({ d, act, busy }) {
  const tabs = d.status === "done" ? { paper: "Report", evidence: "Evidence" }
    : { paper: d.status === "failed" ? "Result" : "Paper", ...(d.paper && { page: "One page" }), ...(d.claim && { map: "Argument map" }), evidence: "Evidence", critic: "Critic", ...(d.status !== "failed" && { challenge: "Challenge this" }) };
  const [tab, setTab] = useState("paper");
  const [picked, setPicked] = useState("");
  const c = { onPick: i => setPicked(i === picked ? "" : i), picked };
  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", fontFamily: FONT_UI }}>
      <div role="tablist" style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "10px 14px 0" }}>
        {Object.entries(tabs).map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setPicked(""); }} style={{
          padding: "6px 12px", borderRadius: 8, border: "none", cursor: "pointer", fontFamily: FONT_UI, fontSize: 12.5, background: tab === k ? "rgba(255,255,255,0.1)" : "transparent", color: tab === k ? T.text : T.textSub }}>{label}</button>)}
      </div>
      <div key={tab} role="tabpanel" style={{ flex: 1, overflow: "auto", padding: "16px 22px 30px" }}>
        <div style={{ maxWidth: 760 }}>
          {tab === "paper" && (d.status === "done" ? <Analysis d={d} c={c} /> : d.status === "failed" ? <>
            <h2 style={{ fontSize: 20, margin: "0 0 10px", color: T.text }}>This thesis failed</h2><p style={p}>{d.failed}</p>
            {d.claim && <Box title="Last claim">{d.claim}</Box>}<p style={small}>A failed thesis is a real result: the evidence tab shows why.</p></> : <Paper d={d} c={c} />)}
          {tab === "page" && <><Box title="Thesis" color={T.blue}>{d.claim}</Box><Sentences list={d.paper.one_page} {...c} /></>}
          {tab === "map" && <ArgumentMap d={d} c={c} />}
          {tab === "evidence" && <Evidence d={d} c={c} />}
          {tab === "critic" && <Critic d={d} />}
          {tab === "challenge" && <Challenge d={d} act={act} busy={busy} />}
          {tab === "paper" && d.private && <div style={{ marginTop: 20 }}>
            <p style={small}>A private draft: NEXT chose the question and wrote it by itself. It is only here, not in Obsidian.</p>
            <Button disabled={busy} onClick={() => act(async () => { await call(`/${d.id}/keep`, "POST"); return "Saved to Obsidian."; })}>Save to Obsidian</Button></div>}
          {tab === "paper" && !d.private && <p style={{ ...small, marginTop: 20 }}>{d.note_error || (d.note && `Saved in Obsidian: ${d.note}`)}</p>}
        </div>
      </div>
      {picked && <EvidenceCard d={d} id={picked} onClose={() => setPicked("")} />}
    </div>
  );
}

function Progress({ d, act, busy, budget }) {
  const at = d.stages.findIndex(s => s.id === (d.stage === "challenge" ? "repair" : d.stage));
  const go = (what) => act(async () => { await call(`/${d.id}/${what}`, "POST"); return ""; });
  const facts = [["Spent", `${money(d.spent_usd)} of ${money(budget)}`], ["Searches", `${d.searches} of ${d.limits.thesis_max_searches}`], ["Read", `${d.reads} of ${d.limits.thesis_max_reads}`],
    ...(d.minutes != null ? [["Time", `${Math.floor(d.minutes)} of ${d.limits.thesis_max_minutes} min`]] : [])];
  return <>
    {(d.question || d.claim) && <Box title={d.claim ? "Claim so far" : "Question"} color={T.blue}>{d.claim || d.question}</Box>}
    <ol style={{ listStyle: "none", margin: "0 0 12px", padding: 0, display: "grid", gridTemplateRows: "repeat(4, auto)", gridAutoFlow: "column", gridAutoColumns: "minmax(0, 1fr)" }}>
      {d.stages.map((s, i) => <li key={s.id} aria-current={i === at ? "step" : undefined} style={{ display: "flex", gap: 10, padding: "5px 0", fontSize: 13, color: i === at ? T.text : i < at ? T.green : T.textMuted }}>
        <span aria-hidden>{i < at ? "✓" : i === at ? "●" : "○"}</span>{s.name}</li>)}
    </ol>
    <p role="status" style={{ ...p, fontSize: 13, color: d.status === "paused" ? T.orange : T.text }}>
      {d.status === "running" ? (d.pausing ? "Finishing this step, then pausing." : d.doing || "Starting") : d.status === "paused" ? `Paused. ${d.why} Everything so far is saved.` : "Cancelled."}</p>
    <dl style={{ display: "flex", flexWrap: "wrap", gap: "8px 26px", margin: "0 0 16px" }}>{facts.map(([k, v]) => <div key={k}><dt style={small}>{k}</dt><dd style={{ margin: 0, fontSize: 13.5, color: T.text }}>{v}</dd></div>)}</dl>
    <div style={{ display: "flex", gap: 8 }}>
      {d.status === "running" && <Button disabled={busy || d.pausing} onClick={() => go("pause")}>Pause</Button>}
      {d.status === "paused" && <Button primary disabled={busy} onClick={() => go("resume")}>Resume</Button>}
      {d.status !== "cancelled" && <Button disabled={busy} onClick={() => { if (window.confirm("Cancel this thesis? It can’t be resumed.")) go("cancel"); }}>Cancel</Button>}
    </div>
  </>;
}

/** What one thesis may cost, and Anthropic's prices as Steve copied them. */
function Budget({ data, act, busy }) {
  const mine = data.prices[data.model] || {};
  const [v, setV] = useState({ budget: data.budget ?? "", input: mine.input ?? "", output: mine.output ?? "", web: data.prices.web_search_per_1000 ?? "" });
  const num = (k, label) => <label style={{ ...small, display: "block", marginBottom: 8 }}>{label}
    <input type="number" min="0" step="0.01" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} style={{ ...field, marginTop: 3 }} /></label>;
  const save = () => act(async () => {
    const n = k => (v[k] === "" ? null : Number(v[k]));
    const prices = { ...data.prices, [data.model]: { input: n("input"), output: n("output") } };
    if (n("web")) prices.web_search_per_1000 = n("web"); else delete prices.web_search_per_1000;
    const r = await fetch(`${API}/config`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ thesis_budget_usd: n("budget"), model_prices: prices }) });
    if (!r.ok) throw new Error("The budget couldn’t be saved.");
    return "Saved.";
  });
  return (
    <details open={!!data.not_ready} style={{ margin: "14px 0" }}>
      <summary style={{ ...small, cursor: "pointer" }}>Budget{data.budget ? `: ${money(data.budget)} per thesis` : ""}</summary>
      <div style={{ paddingTop: 10 }}>
        {num("budget", "Most one thesis may cost, in dollars")}
        <p style={small}>Copy the prices for {data.model} from <a href={data.price_page} target="_blank" rel="noreferrer" style={{ color: T.cyan }}>Anthropic’s pricing page</a>.</p>
        {num("input", "Input, dollars per million tokens")}
        {num("output", "Output, dollars per million tokens")}
        {num("web", "Web search, dollars per 1,000 (empty: papers only)")}
        <Button disabled={busy} onClick={save}>Save budget</Button>
      </div>
    </details>
  );
}

const DAYS = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

/** NEXT's own projects: off until Steve turns them on, at most one in seven days. */
function Explore({ data, budget, act, busy }) {
  const [v, setV] = useState(data);
  const put = (k, x) => setV({ ...v, [k]: x });
  const send = (on, text) => act(async () => {
    const { interests, when, day, at, idle_minutes } = v;
    const s = on ? { on, interests, when, day, at, idle_minutes: Number(idle_minutes) } : { on };
    await call("/explore", "POST", s); setV({ ...v, on }); return text;
  });
  const label = { ...small, display: "block", marginBottom: 8 };
  return (
    <details style={{ margin: "14px 0" }}>
      <summary style={{ ...small, cursor: "pointer" }}>Explore: {data.on ? "on" : "off"}</summary>
      <div style={{ paddingTop: 10 }}>
        <p style={{ ...small, margin: "0 0 10px" }}>NEXT picks its own question and writes a private draft, at most once in seven days{budget ? ` and for at most ${money(budget)} each` : ""}. It only starts while NEXT is open.</p>
        <label style={label}>What interests you
          <textarea value={v.interests} maxLength={1000} rows={3} onChange={e => put("interests", e.target.value)} style={{ ...field, marginTop: 3, resize: "vertical" }} /></label>
        <label style={label}>Start
          <select value={v.when} onChange={e => put("when", e.target.value)} style={{ ...field, marginTop: 3 }}>
            <option value="time">At a set time</option><option value="idle">When I’m not using the Mac</option></select></label>
        {v.when === "time" ? <>
          <label style={label}>Day<select value={v.day} onChange={e => put("day", e.target.value)} style={{ ...field, marginTop: 3 }}>{Object.entries(DAYS).map(([k, d]) => <option key={k} value={k}>{d}</option>)}</select></label>
          <label style={label}>Time<input type="time" value={v.at} onChange={e => put("at", e.target.value)} style={{ ...field, marginTop: 3, colorScheme: "dark" }} /></label></>
          : <label style={label}>Minutes without mouse or keyboard<input type="number" min="5" max="600" step="1" value={v.idle_minutes} onChange={e => put("idle_minutes", e.target.value)} style={{ ...field, marginTop: 3 }} /></label>}
        <p style={{ ...small, margin: "0 0 10px" }}>NEXT also sees the titles of your recent notes, never their text.</p>
        <div style={{ display: "flex", gap: 8 }}>
          <Button primary={!data.on} disabled={busy} onClick={() => send(true, data.on ? "Saved." : "Explore is on.")}>{data.on ? "Save" : "Turn on"}</Button>
          {data.on && <Button disabled={busy} onClick={() => send(false, "Explore is off.")}>Turn off</Button>}
        </div>
        {data.on && <p role="status" style={{ ...small, margin: "10px 0 0" }}>{data.plan}</p>}
        {data.trouble && <p role="alert" style={{ ...small, color: T.orange }}>{data.trouble}</p>}
      </div>
    </details>
  );
}

export default function ThesesPanel({ accent, open, onClose }) {
  const [data, setData] = useState(null);
  const [chosen, setChosen] = useState(open || "");
  const [d, setD] = useState(null);
  const [explore, setExplore] = useState(null);
  const [mode, setMode] = useState("create");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState({ text: "" });
  const [busy, setBusy] = useState(false);

  const id = chosen || data?.theses[0]?.id || "";
  const load = useCallback(async () => {
    try {
      setData(await call(""));
      setExplore(await call("/explore").catch(() => null));     // refused away from this Mac
      if (id) setD(await call(`/${id}`));
    } catch (e) { setMsg({ text: e.message, bad: true }); }
  }, [id]);
  const live = !d || d.status === "running";
  useEffect(() => { load(); const t = setInterval(load, live ? 2000 : 8000); return () => clearInterval(t); }, [load, live]);

  const act = async (work) => {
    setBusy(true); setMsg({ text: "" });
    try { setMsg({ text: await work() }); } catch (e) { setMsg({ text: e.message, bad: true }); if (e.school) setMode("coach"); }
    await load();
    setBusy(false);
  };
  const start = () => act(async () => {
    if (mode === "coach") { await call("/coach", "POST", { topic: text }); setText(""); return "The tutor is open."; }
    const r = await call("", "POST", mode === "create" ? { mode, topic: text } : { mode, text });
    setText(""); setChosen(r.id); return "";
  });
  const shown = d && d.id === id ? d : null;
  const finished = shown && ["survived", "narrowed", "failed", "done"].includes(shown.status);
  const min = mode === "analyze" ? 20 : 3;
  return (
    <div style={{
      position: "fixed", top: 48, left: 64, right: 0, bottom: 72, zIndex: 60, padding: "8px 16px 12px",
      display: "grid", gridTemplateColumns: "minmax(230px, 310px) minmax(0, 1fr)", gap: 12, fontFamily: FONT_UI, animation: "n-center-in 0.25s ease-out",
    }}>
      <Panel title="Theses">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
          {Object.entries(MODES).map(([k, label]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} style={{
            padding: "5px 9px", borderRadius: 8, border: "none", cursor: "pointer", fontFamily: FONT_UI, fontSize: 12, background: mode === k ? rgba(accent, 0.2) : "transparent", color: mode === k ? T.text : T.textSub }}>{label}</button>)}
        </div>
        <textarea aria-label={mode === "analyze" ? "The thesis to test" : "Topic"} placeholder={mode === "analyze" ? "Paste the thesis" : "Topic"} value={text} rows={mode === "analyze" ? 6 : 2}
          maxLength={mode === "analyze" ? 20000 : 500} onChange={e => setText(e.target.value)} style={{ ...field, resize: "vertical" }} />
        <p style={{ ...small, margin: "6px 0 10px" }}>{HELP[mode]}</p>
        <Button primary disabled={busy || text.trim().length < min || (mode !== "coach" && !!data?.not_ready)} onClick={start}>{mode === "coach" ? "Open the tutor" : "Start"}</Button>
        {mode !== "coach" && data?.not_ready && <p style={{ ...small, color: T.orange }}>{data.not_ready}</p>}
        {data?.problem && <p role="alert" style={{ ...small, color: T.red }}>{data.problem}</p>}
        {msg.text && <p role={msg.bad ? "alert" : "status"} style={{ ...small, color: msg.bad ? T.red : T.green }}>{msg.text}</p>}
        {data && <Budget key={`${data.model}${data.budget}`} data={data} act={act} busy={busy} />}
        {explore && <Explore data={explore} budget={data?.budget} act={act} busy={busy} />}
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {(data?.theses || []).map(t => (
            <li key={t.id}><button type="button" aria-current={t.id === id || undefined} onClick={() => { setChosen(t.id); setMsg({ text: "" }); }} style={{
              width: "100%", textAlign: "left", padding: "8px 10px", borderRadius: 9, border: "none", cursor: "pointer", fontFamily: FONT_UI, fontSize: 13, background: t.id === id ? rgba(accent, 0.16) : "transparent", color: T.text,
            }}>
              <div style={{ overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{t.title}</div>
              <div style={{ fontSize: 11.5, marginTop: 2, color: STATUS[t.status][1] }}>{t.private ? "Private draft, " + STATUS[t.status][0].toLowerCase() : STATUS[t.status][0]}<span style={{ color: T.textSub }}>{t.confidence ? `, ${t.confidence} confidence` : ""}, {money(t.spent_usd)}</span></div>
            </button></li>
          ))}
        </ul>
      </Panel>
      {finished
        ? <WorkspacePanel taskName={shown.title} onClose={onClose} doc={<Finished key={`${shown.id}${shown.version}`} d={shown} act={act} busy={busy} />} />
        : <Panel title={shown ? shown.title : "No thesis yet"} onClose={onClose}>
            {shown ? <Progress d={shown} act={act} busy={busy} budget={data?.budget} /> : <p style={small}>{id ? "Loading…" : "Give NEXT a topic on the left. It looks for evidence on both sides before it takes a position."}</p>}
          </Panel>}
    </div>
  );
}
