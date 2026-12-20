/** Settings — edits backend config.json live through GET/PATCH /config. */
import { useEffect, useState } from "react";
import { API } from "../api";
import { T, FONT_UI, FONT_MONO, rgba } from "../theme";
import Card from "./shell/Card";

const MODELS  = ["claude-opus-5", "claude-sonnet-5", "claude-fable-5-1", "claude-haiku-4-5"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const VOICES  = ["bm_daniel", "bm_george", "bm_lewis", "am_adam", "am_michael", "af_heart", "af_bella", "bf_emma"];
const EDGE_VOICES = ["en-GB-RyanNeural", "en-GB-ThomasNeural", "en-US-GuyNeural", "en-US-ChristopherNeural", "en-GB-SoniaNeural", "en-US-AriaNeural"];


const Row = ({ label, children, hint }) => (
  <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", alignItems: "center", gap: 10, padding: "7px 0", borderBottom: `1px solid ${T.borderSub}` }}>
    <div><div style={{ fontSize: 12, color: T.text }}>{label}</div>{hint && <div style={{ fontSize: 10, color: T.textMuted }}>{hint}</div>}</div>{children}
  </div>
);
const Sel = ({ k, opts, v, set }) => <select value={v(k)} onChange={e => set(k, e.target.value)} style={inp}>{opts.map(o => <option key={o} value={o}>{o}</option>)}</select>;
const Txt = ({ k, type = "text", v, set }) => <input type={type} value={v(k) ?? ""} onChange={e => set(k, type === "number" ? Number(e.target.value) : e.target.value)} style={inp} />;
const Tog = ({ k, v, set, accent }) => <button onClick={() => set(k, !v(k))} style={{ ...inp, width: 90, cursor: "pointer", color: v(k) ? accent : T.textSub, borderColor: v(k) ? rgba(accent, 0.5) : T.border }}>{v(k) ? "ON" : "OFF"}</button>;

export default function SettingsPanel({ accent, onClose }) {
  const [cfg, setCfg] = useState(null);
  const [patch, setPatch] = useState({});
  const [msg, setMsg] = useState("");
  useEffect(() => { fetch(`${API}/config`).then(r => r.json()).then(setCfg).catch(e => setMsg(String(e))); }, []);
  const v = k => (k in patch ? patch[k] : cfg?.[k]);
  const set = (k, val) => setPatch(p => ({ ...p, [k]: val }));
  const save = async () => {
    try {
      const r = await fetch(`${API}/config`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      setCfg(await r.json()); setPatch({}); setMsg("Saved — applies on the next reply.");
    } catch (e) { setMsg(String(e)); }
  };
  if (!cfg) return null;
  return (
    <div style={{ position: "fixed", top: 44, left: 58, right: 0, bottom: 78, zIndex: 60, padding: 18, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, background: "rgba(4,6,15,0.6)", backdropFilter: "blur(6px)", fontFamily: FONT_UI, animation: "n-center-in .3s ease-out" }}>
      <Card title="Intelligence" onClose={onClose} accent={accent}>
        <Row label="Model" hint="Opus 5 default · Fable 5.1 most capable"><Sel k="model" opts={MODELS} v={v} set={set} /></Row>
        <Row label="Default effort" hint="Modes override this (teach = high, deep = xhigh)"><Sel k="effort" opts={EFFORTS} v={v} set={set} /></Row>
        <Row label="Thinking display" hint="summarized = think out loud"><Sel k="thinking_display" opts={["summarized", "omitted"]} v={v} set={set} /></Row>
        <Row label="History depth" hint="prior messages sent as context"><Txt k="history_messages" type="number" v={v} set={set} /></Row>
        <Row label="Max tool rounds"><Txt k="max_tool_rounds" type="number" v={v} set={set} /></Row>
        <Row label="Server web search" hint="Anthropic-hosted search + fetch"><Tog k="server_web_tools" v={v} set={set} accent={accent} /></Row>
        <Row label="Prompt caching"><Tog k="prompt_cache" v={v} set={set} accent={accent} /></Row>
      </Card>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, minHeight: 0 }}>
        <Card title="Persona & voice" style={{ flex: 1 }}>
          <Row label="Assistant name"><Txt k="assistant_name" v={v} set={set} /></Row>
          <Row label="Callsign"><Txt k="callsign" v={v} set={set} /></Row>
          <Row label="Honorific"><Txt k="honorific" v={v} set={set} /></Row>
          <Row label="Your name"><Txt k="user_name" v={v} set={set} /></Row>
          <Row label="TTS engine" hint="kokoro (local, falls back to edge) · edge (neural)"><Sel k="tts_engine" opts={["kokoro", "edge"]} v={v} set={set} /></Row>
          <Row label="TTS voice"><Sel k="tts_voice" opts={VOICES.includes(v("tts_voice")) ? VOICES : [v("tts_voice"), ...VOICES]} v={v} set={set} /></Row>
          <Row label="Edge voice" hint="used when TTS engine is edge or on fallback"><Sel k="tts_edge_voice" opts={EDGE_VOICES.includes(v("tts_edge_voice")) ? EDGE_VOICES : [v("tts_edge_voice"), ...EDGE_VOICES]} v={v} set={set} /></Row>
          <Row label="TTS speed"><Txt k="tts_speed" type="number" v={v} set={set} /></Row>
          <Row label="Speech engine" hint="browser = instant · whisper = local, teachable"><Sel k="stt_engine" opts={["browser", "whisper"]} v={v} set={set} /></Row>
          <Row label="Known vocabulary" hint="comma-separated terms the recognizer should expect">
            <input value={(v("stt_vocabulary") || []).join(", ")} onChange={e => set("stt_vocabulary", e.target.value.split(",").map(s => s.trim()).filter(Boolean))} style={inp} />
          </Row>
        </Card>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button onClick={save} disabled={!Object.keys(patch).length} style={{ background: rgba(accent, 0.14), border: `1px solid ${rgba(accent, 0.5)}`, color: accent, borderRadius: 6, padding: "8px 16px", fontSize: 12, cursor: "pointer", fontFamily: FONT_UI, opacity: Object.keys(patch).length ? 1 : 0.4 }}>Save changes</button>
          <button onClick={() => setPatch({})} style={{ background: "transparent", border: `1px solid ${T.border}`, color: T.textSub, borderRadius: 6, padding: "8px 14px", fontSize: 12, cursor: "pointer", fontFamily: FONT_UI }}>Discard</button>
          <span style={{ fontSize: 11, color: T.textSub, fontFamily: FONT_MONO }}>{msg}</span>
        </div>
      </div>
    </div>
  );
}
const inp = { background: "rgba(0,0,0,0.35)", color: "rgba(232,238,255,0.9)", border: "1px solid rgba(140,170,255,0.12)", borderRadius: 6, padding: "6px 9px", fontFamily: "'Inter',system-ui,sans-serif", fontSize: 12, outline: "none", width: "100%", boxSizing: "border-box" };
