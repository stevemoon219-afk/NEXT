/** Recipes: saved automations. Steve edits, saves, turns on and runs them here; NEXT can only draft one. */
import { useCallback, useEffect, useState } from "react";
import { API } from "../api";
import { T, FONT_UI, rgba, inputStyle } from "../theme";
import { Panel, Button, IconButton } from "./shell/ui";

const field = { ...inputStyle, padding: "7px 10px", fontSize: 12.5 };
const small = { fontSize: 12, color: T.textSub };
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

// What each step needs. "list" is a list of words, "num" a number; the rest is text or a choice.
const STEPS = {
  read_first_page: { label: "Read the first page", file: true, fields: {} },
  choose_subject:  { label: "Choose a subject", file: true, fields: { from: ["Subjects, with commas", "list"], min_confidence: ["Sure enough from", "num"] } },
  move_file:       { label: "Move the file", file: true, fields: { to: ["To this folder"] } },
  open_app:        { label: "Open an app", fields: { app: ["App"], file: ["File (optional)"] } },
  place_window:    { label: "Place a window", fields: { app: ["App"], where: ["Where", ["left", "right", "full"]] } },
  press:           { label: "Press a control", fields: { name: ["Its label"], app: ["App"] } },
  press_key:       { label: "Press keys", fields: { keys: ["Keys, e.g. cmd+s"], app: ["App"] } },
  type_text:       { label: "Type text", fields: { text: ["Text", "long"], app: ["App"] } },
  add_note:        { label: "Add to a note", fields: { path: ["Note, e.g. AI/{date}.md"], text: ["Text", "long"] } },
  run_shortcut:    { label: "Run a Shortcut", fields: { name: ["Name of the Shortcut"] } },
  say:             { label: "Show a message", fields: { text: ["Message"] } },
};
const TRIGGERS = { manual: "When I start it", time: "At a time", folder: "When a file arrives", app: "When an app opens" };
const NEW_TRIGGER = {
  manual: { type: "manual" }, time: { type: "time", at: "16:00", days: DAYS.slice(0, 5) },
  folder: { type: "folder", path: "~/Downloads", extensions: ["pdf"] }, app: { type: "app", name: "" },
};
const BLANK = { id: "new", draft: true, name: "", agents: 1, trigger: NEW_TRIGGER.manual, steps: [{ do: "open_app", app: "" }], if_unsure: "ask_with_top_two", max_tier: 1 };

async function call(path, method = "GET", body) {
  const r = await fetch(`${API}/api/recipes${path}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

const when = t => ({
  manual: () => "Started by you", app: () => `When ${t.name} opens`,
  time: () => `${t.at}, ${t.days.length === 7 ? "every day" : t.days.join(" ")}`, folder: () => `New ${t.extensions.join(", ")} in ${t.path}`,
}[t.type]?.() || "");
const words = s => s.split(",").map(x => x.trim()).filter(Boolean);

/** A list typed with commas. It keeps its own text, so a comma can be typed. */
function List({ value, onChange, label }) {
  const [text, setText] = useState((value || []).join(", "));
  return <input aria-label={label} value={text} style={field} onChange={e => { setText(e.target.value); onChange(words(e.target.value)); }} />;
}
const Labeled = ({ label, children, wide }) => (
  <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: wide ? "1 1 100%" : "1 1 150px", ...small }}>{label}{children}</label>
);
function Pick({ value, options, onChange, label }) {
  return (
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} style={field}>
      {Object.entries(options).map(([v, text]) => <option key={v} value={v}>{text}</option>)}
    </select>
  );
}

function Trigger({ t, set }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
      <Labeled label="Starts"><Pick value={t.type} options={TRIGGERS} onChange={v => set(NEW_TRIGGER[v])} /></Labeled>
      {t.type === "time" && <Labeled label="Time"><input type="time" value={t.at} onChange={e => set({ ...t, at: e.target.value })} style={field} /></Labeled>}
      {t.type === "time" && (
        <div role="group" aria-label="Days" style={{ display: "flex", gap: 4, flex: "1 1 100%" }}>
          {DAYS.map(d => {
            const on = t.days.includes(d);
            return <Button key={d} aria-pressed={on} style={{ padding: "5px 9px", ...(on && { background: rgba(T.blue, 0.35) }) }}
              onClick={() => set({ ...t, days: DAYS.filter(x => (x === d ? !on : t.days.includes(x))) })}>{d}</Button>;
          })}
        </div>
      )}
      {t.type === "folder" && <Labeled label="Folder"><input value={t.path} onChange={e => set({ ...t, path: e.target.value })} style={field} /></Labeled>}
      {t.type === "folder" && <Labeled label="Kinds of files"><List value={t.extensions} onChange={v => set({ ...t, extensions: v })} /></Labeled>}
      {t.type === "app" && <Labeled label="App"><input value={t.name} onChange={e => set({ ...t, name: e.target.value })} style={field} /></Labeled>}
    </div>
  );
}

function Step({ s, n, last, hasFile, set, move, remove }) {
  const kind = STEPS[s.do], options = Object.fromEntries(Object.entries(STEPS).filter(([k, v]) => hasFile || !v.file || k === s.do).map(([k, v]) => [k, v.label]));
  return (
    <li style={{ padding: "10px 0", borderBottom: `1px solid ${T.borderSub}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ ...small, width: 18 }}>{n + 1}</span>
        <Pick label={`Step ${n + 1}`} value={s.do} options={options} onChange={v => set({ do: v, ...(v === "place_window" ? { where: "left" } : v === "choose_subject" ? { from: ["Math", "Physics"], min_confidence: 0.85 } : {}) })} />
        <Button disabled={n === 0} aria-label="Move up" onClick={() => move(-1)} style={{ padding: "7px 9px" }}>↑</Button>
        <Button disabled={last} aria-label="Move down" onClick={() => move(1)} style={{ padding: "7px 9px" }}>↓</Button>
        <IconButton icon="close" title="Remove this step" onClick={remove} />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, margin: "8px 0 0 24px" }}>
        {Object.entries(kind?.fields || {}).map(([k, [label, type]]) => (
          <Labeled key={`${s.do}-${k}`} label={label} wide={type === "long" || type === "list"}>
            {type === "list" ? <List value={s[k]} onChange={v => set({ ...s, [k]: v })} />
              : Array.isArray(type) ? <Pick value={s[k] || type[0]} options={Object.fromEntries(type.map(x => [x, x]))} onChange={v => set({ ...s, [k]: v })} />
              : type === "num" ? <input type="number" step="0.05" min="0.5" max="1" value={s[k] ?? 0.85} onChange={e => set({ ...s, [k]: Number(e.target.value) })} style={field} />
              : type === "long" ? <textarea rows={3} value={s[k] || ""} onChange={e => set({ ...s, [k]: e.target.value })} style={{ ...field, resize: "vertical" }} />
              : <input value={s[k] || ""} onChange={e => set({ ...s, [k]: e.target.value })} style={field} />}
          </Labeled>
        ))}
      </div>
    </li>
  );
}

function Editor({ recipe, onSaved, onDone, busy, act }) {
  const [r, setR] = useState(recipe);
  const set = patch => setR(x => ({ ...x, ...patch }));
  const edits = ({ name, agents, trigger, steps: st, if_unsure, max_tier }) => ({ name, agents, trigger, steps: st, if_unsure, max_tier });
  const changed = recipe.draft || JSON.stringify(edits(r)) !== JSON.stringify(edits(recipe));
  const steps = r.steps.map((s, n) => ({ s, n }));
  const move = (n, by) => { const a = [...r.steps]; [a[n], a[n + by]] = [a[n + by], a[n]]; set({ steps: a }); };
  const save = () => act(async () => {
    onSaved((await call(`/${r.id}`, "PUT", edits(r))).id);
    return "Saved.";
  });
  return (
    <>
      {recipe.error && <p style={{ ...small, color: T.red, marginTop: 0 }}>This file can’t be read: {recipe.error}</p>}
      {(recipe.notes || []).map(x => <p key={x} style={{ ...small, color: T.orange, margin: "0 0 6px" }}>{x}</p>)}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <Labeled label="Name"><input value={r.name} onChange={e => set({ name: e.target.value })} style={field} /></Labeled>
        {r.steps.some(s => s.do === "choose_subject") && <Labeled label="If NEXT isn’t sure"><Pick value={r.if_unsure || "ask_with_top_two"} options={{ ask_with_top_two: "Ask me, with the best two", skip: "Leave the file" }} onChange={v => set({ if_unsure: v })} /></Labeled>}
        <Labeled label="Agents"><Pick value={String(r.agents || 1)} options={{ 1: "1", 2: "2", 3: "3", 4: "4" }} onChange={v => set({ agents: Number(v) })} /></Labeled>
      </div>
      <Trigger key={r.trigger.type} t={r.trigger} set={t => set({ trigger: t })} />
      <ol style={{ listStyle: "none", margin: "10px 0", padding: 0 }}>
        {steps.map(({ s, n }) => (
          <Step key={`${n}-${s.do}-${r.steps.length}`} s={s} n={n} last={n === r.steps.length - 1} hasFile={r.trigger.type === "folder"}
            set={x => set({ steps: r.steps.map((y, m) => (m === n ? x : y)) })} move={by => move(n, by)}
            remove={() => set({ steps: r.steps.filter((_, m) => m !== n) })} />
        ))}
      </ol>
      <Button onClick={() => set({ steps: [...r.steps, { do: "open_app", app: "" }] })}>Add a step</Button>
      <p style={{ ...small, lineHeight: 1.5 }}>
        A recipe does reversible steps alone and asks you before anything else.
        In folders and texts you can use {"{subject} {name} {stem} {ext} {date} {year} {month} {day}"}.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <Button primary disabled={!changed || busy} onClick={save}>{changed ? "Save" : "Saved"}</Button>
        {!recipe.draft && <Button disabled={changed || busy} onClick={() => act(async () => {
          const out = await call(`/${r.id}/run`, "POST");
          return [...out.done, ...out.stayed.map(x => `✗ ${x}`)].join("\n") || "There was nothing to do.";
        }, "Running…")}>Run now</Button>}
        {recipe.can_undo && <Button disabled={busy} onClick={() => act(async () => (await call(`/${r.id}/undo`, "POST")).text)}>Undo the last run</Button>}
        <Button disabled={busy} style={{ marginLeft: "auto", color: T.red }} onClick={() => {
          if (recipe.id === "new") { onDone(); return; }
          if (recipe.draft || window.confirm(`Delete “${recipe.name}”? This can’t be undone.`)) act(async () => { await call(`/${r.id}`, "DELETE"); onDone(); return ""; });
        }}>{recipe.draft ? "Discard" : "Delete"}</Button>
      </div>
    </>
  );
}

export default function RecipesPanel({ accent, open, onClose }) {
  const [data, setData] = useState(null);
  const [chosen, setChosen] = useState(open || "");
  const [blank, setBlank] = useState(false);
  const [msg, setMsg] = useState({ text: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => call("").then(setData).catch(e => setMsg({ text: `Recipes can’t be loaded: ${e.message}`, bad: true })), []);
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (open) { setChosen(open); setBlank(false); load(); } }, [open, load]);

  const act = async (work, doing = "") => {
    setBusy(true); setMsg({ text: doing });
    try { setMsg({ text: await work() }); } catch (e) { setMsg({ text: e.message, bad: true }); }
    await load();
    setBusy(false);
  };
  const list = [...(blank ? [BLANK] : []), ...(data?.recipes || [])];
  const recipe = list.find(r => r.id === (blank ? "new" : chosen)) || (!blank && list[0]) || null;
  return (
    <div style={{
      position: "fixed", top: 48, left: 64, right: 0, bottom: 72, zIndex: 60, padding: "8px 16px 12px",
      display: "grid", gridTemplateColumns: "minmax(210px, 300px) minmax(0, 1fr)", gap: 12, fontFamily: FONT_UI, animation: "n-center-in 0.25s ease-out",
    }}>
      <Panel title="Recipes">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          <Button onClick={() => { setBlank(true); setMsg({ text: "" }); }}>New</Button>
          <Button onClick={() => act(async () => (await call("/record", "POST", { on: !data?.recording })).text)}>{data?.recording ? "Stop recording" : "Watch me do it"}</Button>
        </div>
        {data && !data.on && <p style={{ ...small, color: T.orange }}>Recipes are turned off in Settings, so none will run.</p>}
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {list.map(r => (
            <li key={r.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "4px 0" }}>
              <button type="button" aria-current={r === recipe || undefined} onClick={() => { setBlank(false); setChosen(r.id); setMsg({ text: "" }); }} style={{
                flex: 1, minWidth: 0, textAlign: "left", padding: "8px 10px", borderRadius: 9, border: "none", cursor: "pointer", fontFamily: FONT_UI,
                background: r === recipe ? rgba(accent, 0.16) : "transparent", color: T.text, fontSize: 13,
              }}>
                <div style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{r.name || "New recipe"}</div>
                <div style={{ fontSize: 11.5, color: r.error || r.problem ? T.red : T.textSub, marginTop: 2 }}>{r.error ? "Can’t be read" : r.problem || (r.draft ? "Not saved yet" : when(r.trigger))}</div>
              </button>
              {!r.draft && (
                <Button role="switch" aria-checked={!!r.enabled} aria-label={`${r.name} on`} disabled={!!r.error || busy || r.trigger.type === "manual"}
                  title={r.trigger.type === "manual" ? "You start this one yourself" : ""}
                  onClick={() => act(async () => { await call(`/${r.id}/enabled`, "POST", { on: !r.enabled }); return ""; })}
                  style={{ padding: "5px 9px", ...(r.enabled && { background: rgba(T.green, 0.25) }) }}>{r.enabled ? "On" : "Off"}</Button>
              )}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={recipe ? (recipe.draft ? "Check it, then save" : recipe.name) : "Recipe"} onClose={onClose}>
        {msg.text && <p role={msg.bad ? "alert" : "status"} style={{ margin: "0 0 12px", fontSize: 12.5, whiteSpace: "pre-wrap", color: msg.bad ? T.red : T.green }}>{msg.text}</p>}
        {recipe ? <Editor key={`${recipe.id}:${recipe.draft}`} recipe={{ ...recipe, trigger: recipe.trigger || NEW_TRIGGER.manual }} busy={busy} act={act}
          onSaved={id => { setBlank(false); setChosen(id); }} onDone={() => { setBlank(false); setChosen(""); }} />
          : <p style={small}>{data ? "No recipes yet." : "Loading…"}</p>}
      </Panel>
    </div>
  );
}
