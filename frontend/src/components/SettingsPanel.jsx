/** Settings — edits backend config.json live through GET/PATCH /config. */
import { useEffect, useState } from "react";
import { API } from "../api";
import { T, FONT_UI, rgba, inputStyle } from "../theme";
import { Panel, Button } from "./shell/ui";

const MODELS  = ["claude-opus-5", "claude-sonnet-5", "claude-fable-5-1", "claude-haiku-4-5"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const VOICES  = ["bm_daniel", "bm_george", "bm_lewis", "am_adam", "am_michael", "af_heart", "af_bella", "bf_emma"];
const EDGE_VOICES = ["en-GB-RyanNeural", "en-GB-ThomasNeural", "en-US-GuyNeural", "en-US-ChristopherNeural", "en-GB-SoniaNeural", "en-US-AriaNeural"];

const fieldStyle = { ...inputStyle, padding: "7px 10px", fontSize: 12.5 };

const Row = ({ label, children, hint }) => (
  <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 155px) 1fr", alignItems: "center", gap: 12, padding: "8px 0", borderBottom: `1px solid ${T.borderSub}` }}>
    <div>
      <div style={{ fontSize: 12.5, color: T.text }}>{label}</div>
      {hint && <div style={{ fontSize: 11, color: T.textMuted, marginTop: 1 }}>{hint}</div>}
    </div>
    {children}
  </div>
);
const Sel = ({ k, opts, v, set }) => (
  <select value={v(k) ?? ""} onChange={e => set(k, e.target.value)} style={fieldStyle}>
    {opts.map(o => <option key={o} value={o}>{o}</option>)}
  </select>
);
const Txt = ({ k, type = "text", step, min, max, v, set }) => (
  <input type={type} step={step} min={min} max={max} value={v(k) ?? ""}
    onChange={e => set(k, type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value)}
    style={fieldStyle} />
);
const Tog = ({ k, v, set, accent }) => {
  const on = !!v(k);
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => set(k, !on)} style={{
      justifySelf: "start", display: "inline-flex", alignItems: "center", gap: 8,
      padding: "5px 12px 5px 6px", borderRadius: 99, border: "none", cursor: "pointer",
      fontFamily: FONT_UI, fontSize: 12, fontWeight: 500,
      background: on ? rgba(accent, 0.18) : "rgba(255,255,255,0.06)",
      color: on ? T.text : T.textSub, transition: "background 0.15s",
    }}>
      <span style={{
        width: 28, height: 16, borderRadius: 99, position: "relative",
        background: on ? accent : "rgba(255,255,255,0.16)", transition: "background 0.15s",
      }}>
        <span style={{
          position: "absolute", top: 2, left: on ? 14 : 2, width: 12, height: 12,
          borderRadius: "50%", background: "#05070f", transition: "left 0.15s",
        }} />
      </span>
      {on ? "On" : "Off"}
    </button>
  );
};

/** What NEXT did on this Mac in the last 30 days: ~/.next/actions.db */
function ActionLog() {
  const [rows, setRows] = useState([]);
  const [msg, setMsg] = useState("");
  const call = async (path = "", method = "GET") => {
    const r = await fetch(`${API}/api/actions${path}`, { method });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    return r;
  };
  const load = () => call("?limit=8").then(r => r.json()).then(d => setRows(d.actions)).catch(e => setMsg(`The log can’t be read: ${e.message}`));
  useEffect(() => { load(); }, []);
  const act = work => async () => { try { setMsg(await work()); } catch (e) { setMsg(e.message); } load(); };
  const save = act(async () => {
    const url = URL.createObjectURL(await (await call("/export")).blob());
    Object.assign(document.createElement("a"), { href: url, download: "next-actions.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return "Exported.";
  });
  const clear = () => {
    if (window.confirm("Delete the whole action log? NEXT can’t undo earlier actions after that.")) act(async () => `Deleted ${(await (await call("", "DELETE")).json()).deleted} entries.`)();
  };
  return (
    <>
      {rows.length === 0 && <div style={{ fontSize: 12.5, color: T.textMuted }}>No actions yet.</div>}
      {rows.map(r => (
        <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: `1px solid ${T.borderSub}`, fontSize: 12 }}>
          <span style={{ color: T.textMuted, fontVariantNumeric: "tabular-nums" }}>{r.ts.slice(5, 16).replace("T", " ")}</span>
          <span title={r.inputs} style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.tool.replaceAll("_", " ")}</span>
          <span style={{ color: T.textSub }}>{r.undone_at ? "undone" : r.result.split(":")[0]}</span>
          {r.can_undo && <Button style={{ padding: "3px 9px" }} onClick={act(async () => (await (await call(`/${r.id}/undo`, "POST")).json()).text)}>Undo</Button>}
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12 }}>
        <Button onClick={save}>Export</Button>
        <Button onClick={clear} style={{ color: T.red }}>Delete all</Button>
        <span role="status" style={{ fontSize: 12, color: T.textSub }}>{msg}</span>
      </div>
    </>
  );
}

export default function SettingsPanel({ accent, onClose }) {
  const [cfg, setCfg] = useState(null);
  const [patch, setPatch] = useState({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    let dead = false;
    fetch(`${API}/config`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d => { if (!dead) setCfg(d); })
      .catch(e => { if (!dead) setErr(e.message || String(e)); });
    return () => { dead = true; };
  }, []);

  const v = k => (k in patch ? patch[k] : cfg?.[k]);
  const set = (k, val) => { setMsg(""); setErr(""); setPatch(p => ({ ...p, [k]: val })); };
  const dirtyCount = Object.keys(patch).length;

  const save = async () => {
    setSaving(true); setErr(""); setMsg("");
    try {
      const cleaned = Object.fromEntries(Object.entries(patch).filter(([, val]) => val !== ""));
      const r = await fetch(`${API}/config`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cleaned) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setCfg(await r.json());
      setPatch({});
      setMsg("Saved — applies on the next reply.");
    } catch (e) { setErr(e.message || String(e)); }
    setSaving(false);
  };

  return (
    <div style={{
      position: "fixed", top: 48, left: 64, right: 0, bottom: 72, zIndex: 60, padding: "8px 16px 12px",
      display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 12,
      fontFamily: FONT_UI, animation: "n-center-in 0.25s ease-out",
    }}>
      <Panel title="Intelligence" onClose={!cfg ? onClose : undefined}>
        {!cfg ? (
          <div style={{ fontSize: 13, color: err ? T.red : T.textMuted }}>{err ? `Could not load settings: ${err}` : "Loading settings…"}</div>
        ) : (
          <>
            <Row label="Model" hint="Opus 5 default · Fable 5.1 most capable">
              <Sel k="model" opts={MODELS.includes(v("model")) ? MODELS : [v("model"), ...MODELS].filter(Boolean)} v={v} set={set} />
            </Row>
            <Row label="Default effort" hint="Modes override this (teach = high, deep = xhigh)">
              <Sel k="effort" opts={EFFORTS} v={v} set={set} />
            </Row>
            <Row label="Thinking display" hint="Summarized shows live reasoning">
              <Sel k="thinking_display" opts={["summarized", "omitted"]} v={v} set={set} />
            </Row>
            <Row label="History depth" hint="Prior messages sent as context">
              <Txt k="history_messages" type="number" min={1} max={100} v={v} set={set} />
            </Row>
            <Row label="Max tool rounds">
              <Txt k="max_tool_rounds" type="number" min={1} max={40} v={v} set={set} />
            </Row>
            <Row label="Server web search" hint="Anthropic-hosted search + fetch">
              <Tog k="server_web_tools" v={v} set={set} accent={accent} />
            </Row>
            <Row label="Prompt caching">
              <Tog k="prompt_cache" v={v} set={set} accent={accent} />
            </Row>
          </>
        )}
      </Panel>

      <div style={{ display: "flex", flexDirection: "column", gap: 10, minHeight: 0 }}>
        <Panel title="Persona & voice" onClose={cfg ? onClose : undefined} style={{ flex: 1 }}>
          {!cfg ? (
            <div style={{ fontSize: 13, color: T.textMuted }}>—</div>
          ) : (
            <>
              <Row label="Assistant name"><Txt k="assistant_name" v={v} set={set} /></Row>
              <Row label="Callsign"><Txt k="callsign" v={v} set={set} /></Row>
              <Row label="Honorific"><Txt k="honorific" v={v} set={set} /></Row>
              <Row label="Your name"><Txt k="user_name" v={v} set={set} /></Row>
              <Row label="TTS engine" hint="Kokoro (local) or Edge (neural)"><Sel k="tts_engine" opts={["kokoro", "edge"]} v={v} set={set} /></Row>
              <Row label="TTS voice"><Sel k="tts_voice" opts={VOICES.includes(v("tts_voice")) ? VOICES : [v("tts_voice"), ...VOICES].filter(Boolean)} v={v} set={set} /></Row>
              <Row label="Edge voice" hint="Fallback or primary when engine is Edge"><Sel k="tts_edge_voice" opts={EDGE_VOICES.includes(v("tts_edge_voice")) ? EDGE_VOICES : [v("tts_edge_voice"), ...EDGE_VOICES].filter(Boolean)} v={v} set={set} /></Row>
              <Row label="TTS speed"><Txt k="tts_speed" type="number" step="0.05" min="0.5" max="2" v={v} set={set} /></Row>
              <Row label="Speech engine" hint="Browser = instant · Whisper = local"><Sel k="stt_engine" opts={["browser", "whisper"]} v={v} set={set} /></Row>
              <Row label="Known vocabulary" hint="Comma-separated terms to recognize">
                <input value={(v("stt_vocabulary") || []).join(", ")}
                  onChange={e => set("stt_vocabulary", e.target.value.split(",").map(s => s.trim()).filter(Boolean))}
                  style={fieldStyle} />
              </Row>
            </>
          )}
        </Panel>
        {cfg && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", borderRadius: T.radius, background: T.panelSolid, border: `1px solid ${T.border}` }}>
            <Button primary onClick={save} disabled={!dirtyCount || saving}>
              {saving ? "Saving…" : dirtyCount ? `Save ${dirtyCount} change${dirtyCount > 1 ? "s" : ""}` : "Saved"}
            </Button>
            {dirtyCount > 0 && <Button onClick={() => setPatch({})}>Discard</Button>}
            <span style={{ fontSize: 12, color: err ? T.red : T.textSub, marginLeft: 4 }}>{err || msg}</span>
          </div>
        )}
      </div>

      {cfg && (
        <Panel title="Modules & action log" style={{ gridColumn: "1 / -1" }}>
          <Row label="Guardian" hint="Site checks and corrections"><Tog k="guard" v={v} set={set} accent={accent} /></Row>
          <Row label="Recipes" hint="Saved automations"><Tog k="recipes" v={v} set={set} accent={accent} /></Row>
          <Row label="Theses" hint="Research that NEXT does by itself"><Tog k="thesis" v={v} set={set} accent={accent} /></Row>
          <Row label="Hover teaching" hint="Hold Option and keep still"><Tog k="hover_teaching" v={v} set={set} accent={accent} /></Row>
          <Row label="Read bubbles aloud"><Tog k="bubble_speak" v={v} set={set} accent={accent} /></Row>
          <div style={{ fontSize: 12.5, color: T.text, margin: "14px 0 4px" }}>Last actions (kept for 30 days)</div>
          <ActionLog />
        </Panel>
      )}
    </div>
  );
}
