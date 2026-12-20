/**
 * My Knowledge & Prefs — view, add, edit and delete what NEXT remembers about you,
 * plus a snapshot of persona / voice preferences (edited in Settings).
 */
import { useEffect, useState } from "react";
import { API } from "../api";
import { T, FONT_UI, FONT_MONO, rgba } from "../theme";
import Card from "./shell/Card";
import Icon from "./shell/Icon";

export default function MemoryPanel({ accent, onClose, onSettings }) {
  const [facts, setFacts] = useState([]);
  const [raw, setRaw]     = useState("");
  const [path, setPath]   = useState("");
  const [cfg, setCfg]     = useState(null);
  const [draft, setDraft] = useState("");
  const [editRaw, setEditRaw] = useState(false);
  const [saving, setSaving]   = useState(false);
  const [err, setErr]     = useState("");

  const load = async () => {
    try {
      const [f, c] = await Promise.all([fetch(`${API}/memory/facts`).then(r => r.json()), fetch(`${API}/config`).then(r => r.json())]);
      setFacts(f.facts || []); setRaw(f.content || ""); setPath(f.path || ""); setCfg(c);
    } catch (e) { setErr(String(e)); }
  };
  useEffect(() => { load(); }, []);

  const save = async (body) => {
    setSaving(true); setErr("");
    try {
      const r = await fetch(`${API}/memory/facts`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json(); setFacts(d.facts || []); if (body.content !== undefined) setRaw(body.content);
      else setRaw((d.facts || []).map(f => `- ${f}`).join("\n") + "\n");
    } catch (e) { setErr(String(e)); }
    setSaving(false);
  };
  const add = () => { const f = draft.trim(); if (!f) return; const stamp = new Date().toISOString().slice(0, 10); save({ facts: [...facts, `${stamp} — ${f}`] }); setDraft(""); };
  const remove = i => save({ facts: facts.filter((_, k) => k !== i) });
  const categorize = f => /prefer|like|dislike|want/i.test(f) ? "preference" : /project|build|working on/i.test(f) ? "project" : /decid|always|never/i.test(f) ? "decision" : "fact";
  const catColor = { preference: T.purple, project: T.green, decision: T.orange, fact: T.blue };

  return (
    <div style={{ position: "fixed", top: 44, left: 58, right: 0, bottom: 78, zIndex: 60, padding: 18, display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 16, background: "rgba(4,6,15,0.6)", backdropFilter: "blur(6px)", fontFamily: FONT_UI, animation: "n-center-in .3s ease-out" }}>
      <Card title={`What NEXT remembers · ${facts.length}`} onClose={onClose} onMore={() => setEditRaw(e => !e)} accent={accent}>
        {err && <div style={{ color: T.red, fontSize: 11, marginBottom: 8 }}>{err}</div>}
        {editRaw ? (
          <>
            <textarea value={raw} onChange={e => setRaw(e.target.value)} spellCheck={false} style={{ width: "100%", minHeight: 260, background: "rgba(0,0,0,0.35)", color: T.text, border: `1px solid ${T.border}`, borderRadius: 6, padding: 10, fontFamily: FONT_MONO, fontSize: 12, lineHeight: 1.5, outline: "none" }} />
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button onClick={() => save({ content: raw })} disabled={saving} style={btn(accent)}>Save note</button>
              <button onClick={() => setEditRaw(false)} style={btn(T.textSub)}>Back to list</button>
              <span style={{ marginLeft: "auto", fontSize: 10, color: T.textMuted, fontFamily: FONT_MONO }}>{path}</span>
            </div>
          </>
        ) : (
          <>
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <input value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => e.key === "Enter" && add()} placeholder="Add something NEXT should remember…" style={{ flex: 1, background: "rgba(0,0,0,0.35)", color: T.text, border: `1px solid ${T.border}`, borderRadius: 6, padding: "8px 10px", fontFamily: FONT_UI, fontSize: 12, outline: "none" }} />
              <button onClick={add} disabled={saving} style={btn(accent)}>Remember</button>
            </div>
            {facts.length === 0 && <div style={{ color: T.textMuted, fontSize: 12 }}>Nothing stored yet. NEXT adds facts here when you tell it to remember something, and you can add your own above.</div>}
            {facts.map((f, i) => {
              const cat = categorize(f);
              return (
                <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "8px 0", borderBottom: `1px solid ${T.borderSub}`, fontSize: 12.5, lineHeight: 1.45 }}>
                  <span style={{ fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase", color: catColor[cat], border: `1px solid ${rgba(catColor[cat], 0.4)}`, borderRadius: 4, padding: "1px 6px", marginTop: 2, whiteSpace: "nowrap" }}>{cat}</span>
                  <span style={{ flex: 1, color: T.text }}>{f}</span>
                  <button onClick={() => remove(i)} title="Forget" style={{ background: "transparent", border: "none", color: T.textSub, cursor: "pointer", padding: 2 }}><Icon name="close" size={13} /></button>
                </div>
              );
            })}
          </>
        )}
      </Card>
      <Card title="Preferences snapshot" onMore={onSettings}>
        {!cfg ? <div style={{ color: T.textMuted, fontSize: 12 }}>Loading…</div> : (
          <div style={{ fontSize: 12, lineHeight: 1.7 }}>
            {[["Calls you", cfg.honorific], ["Answers to", cfg.callsign], ["Your name", cfg.user_name], ["Model", cfg.model], ["Effort", cfg.effort], ["Voice", cfg.tts_voice], ["Speech engine", cfg.stt_engine], ["Known vocabulary", (cfg.stt_vocabulary || []).join(", ") || "—"], ["History depth", `${cfg.history_messages} messages`], ["Web search", cfg.server_web_tools ? "on (server-side)" : "local fallback"]].map(([k, v]) => (
              <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderBottom: `1px solid ${T.borderSub}`, padding: "4px 0" }}>
                <span style={{ color: T.textSub }}>{k}</span><span style={{ color: T.text, fontFamily: FONT_MONO, fontSize: 11.5, textAlign: "right" }}>{String(v)}</span>
              </div>
            ))}
            <button onClick={onSettings} style={{ ...btn(accent), marginTop: 12 }}>Edit in Settings</button>
            <div style={{ marginTop: 14, fontSize: 11, color: T.textMuted }}>Tip: say "remember that …" or "forget …" and NEXT updates this list itself.</div>
          </div>
        )}
      </Card>
    </div>
  );
}
const btn = c => ({ background: rgba(c, 0.12), border: `1px solid ${rgba(c, 0.45)}`, color: c, borderRadius: 6, padding: "7px 12px", fontSize: 11.5, cursor: "pointer", fontFamily: FONT_UI });
