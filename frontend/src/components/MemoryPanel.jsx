/**
 * My Knowledge & Prefs — view, add, edit and delete what NEXT remembers about you,
 * plus a snapshot of persona / voice preferences (edited in Settings).
 */
import { useEffect, useState } from "react";
import { API } from "../api";
import { T, FONT_UI, FONT_MONO, rgba, inputStyle } from "../theme";
import { Panel, Button, IconButton } from "./shell/ui";

const CAT_COLOR = { preference: T.purple, project: T.green, decision: T.orange, fact: T.blue };
const categorize = f => /prefer|like|dislike|want/i.test(f) ? "preference"
  : /project|build|working on/i.test(f) ? "project"
  : /decid|always|never/i.test(f) ? "decision" : "fact";

export default function MemoryPanel({ onClose, onSettings }) {
  const [facts, setFacts] = useState([]);
  const [raw, setRaw]     = useState("");
  const [path, setPath]   = useState("");
  const [cfg, setCfg]     = useState(null);
  const [draft, setDraft] = useState("");
  const [editRaw, setEditRaw] = useState(false);
  const [saving, setSaving]   = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr]     = useState("");

  useEffect(() => {
    let dead = false;
    Promise.all([
      fetch(`${API}/memory/facts`).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
      fetch(`${API}/config`).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }),
    ]).then(([f, c]) => {
      if (dead) return;
      setFacts(f.facts || []); setRaw(f.content || ""); setPath(f.path || ""); setCfg(c);
    }).catch(e => {
      if (!dead) setErr(e.message || String(e));
    }).finally(() => {
      if (!dead) setLoading(false);
    });
    return () => { dead = true; };
  }, []);

  const flash = msg => { setSavedMsg(msg); setTimeout(() => setSavedMsg(m => (m === msg ? "" : m)), 2000); };

  const save = async (body, msg = "Saved") => {
    setSaving(true); setErr("");
    try {
      const r = await fetch(`${API}/memory/facts`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      setFacts(d.facts || []);
      if (body.content !== undefined) setRaw(body.content);
      else setRaw((d.facts || []).map(f => `- ${f}`).join("\n") + "\n");
      flash(msg);
    } catch (e) { setErr(e.message || String(e)); }
    setSaving(false);
  };

  const add = () => {
    const f = draft.trim();
    if (!f) return;
    const stamp = new Date().toISOString().slice(0, 10);
    save({ facts: [...facts, `${stamp} — ${f}`] }, "Added");
    setDraft("");
  };
  const remove = i => save({ facts: facts.filter((_, k) => k !== i) }, "Removed");

  return (
    <div style={{
      position: "fixed", top: 48, left: 64, right: 0, bottom: 72, zIndex: 60, padding: "8px 16px 12px",
      display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(240px, 1fr)", gap: 12,
      fontFamily: FONT_UI, animation: "n-center-in 0.25s ease-out",
    }}>
      <Panel
        title={`Memory · ${facts.length}`}
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {savedMsg && <span style={{ fontSize: 11.5, color: T.green }}>{savedMsg}</span>}
            <Button onClick={() => setEditRaw(e => !e)} style={{ padding: "5px 11px", fontSize: 12 }}>
              {editRaw ? "List view" : "Raw note"}
            </Button>
          </div>
        }
        onClose={onClose}
      >
        {err && <div style={{ color: T.red, fontSize: 12.5, marginBottom: 10 }}>{err}</div>}
        {loading ? (
          <div style={{ color: T.textMuted, fontSize: 13 }}>Loading memories…</div>
        ) : editRaw ? (
          <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 10 }}>
            <textarea value={raw} onChange={e => setRaw(e.target.value)} spellCheck={false}
              style={{ ...inputStyle, flex: 1, minHeight: 240, fontFamily: FONT_MONO, fontSize: 12.5, lineHeight: 1.55, resize: "none" }} />
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Button primary onClick={() => save({ content: raw })} disabled={saving}>{saving ? "Saving…" : "Save note"}</Button>
              <Button onClick={() => setEditRaw(false)}>Back to list</Button>
              {path && <span style={{ marginLeft: "auto", fontSize: 11, color: T.textMuted, fontFamily: FONT_MONO }}>{path}</span>}
            </div>
          </div>
        ) : (
          <>
            <form onSubmit={e => { e.preventDefault(); add(); }} style={{ display: "flex", gap: 8, marginBottom: 14 }}>
              <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Add something NEXT should remember…"
                style={{ ...inputStyle, flex: 1 }} />
              <Button primary type="submit" disabled={saving || !draft.trim()}>Remember</Button>
            </form>
            {facts.length === 0 && (
              <div style={{ color: T.textMuted, fontSize: 13, lineHeight: 1.55 }}>
                Nothing stored yet. Say “remember that…” or add a note above.
              </div>
            )}
            {facts.map((f, i) => {
              const cat = categorize(f);
              const c = CAT_COLOR[cat];
              return (
                <div key={i} className="ui-row" style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "9px 6px", borderBottom: `1px solid ${T.borderSub}`, borderRadius: 6, fontSize: 13, lineHeight: 1.48 }}>
                  <span style={{ fontSize: 11, fontWeight: 500, color: c, background: rgba(c, 0.14), borderRadius: 99, padding: "2px 8px", marginTop: 1, whiteSpace: "nowrap", textTransform: "capitalize" }}>{cat}</span>
                  <span style={{ flex: 1, color: T.text, wordBreak: "break-word" }}>{f}</span>
                  <IconButton icon="close" title="Forget" size={12} onClick={() => remove(i)} style={{ width: 24, height: 24 }} />
                </div>
              );
            })}
          </>
        )}
      </Panel>

      <Panel title="Preferences" actions={<Button onClick={onSettings} style={{ padding: "5px 11px", fontSize: 12 }}>Edit</Button>}>
        {!cfg ? (
          <div style={{ color: T.textMuted, fontSize: 13 }}>{err ? "Could not load preferences." : "Loading…"}</div>
        ) : (
          <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
            {[
              ["Calls you", cfg.honorific],
              ["Answers to", cfg.callsign],
              ["Your name", cfg.user_name],
              ["Model", cfg.model],
              ["Effort", cfg.effort],
              ["Voice", cfg.tts_voice],
              ["Speech engine", cfg.stt_engine],
              ["Vocabulary", (cfg.stt_vocabulary || []).join(", ") || "—"],
              ["History depth", `${cfg.history_messages} messages`],
              ["Web search", cfg.server_web_tools ? "Server-side" : "Local fallback"],
            ].map(([k, val]) => (
              <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderBottom: `1px solid ${T.borderSub}`, padding: "7px 0" }}>
                <span style={{ color: T.textSub }}>{k}</span>
                <span style={{ color: T.text, fontFamily: FONT_MONO, fontSize: 11.5, textAlign: "right", wordBreak: "break-word" }}>{String(val)}</span>
              </div>
            ))}
            <div style={{ marginTop: 14, fontSize: 12, color: T.textMuted, lineHeight: 1.5 }}>
              Tip: say “remember that…” or “forget…” and NEXT updates this list automatically.
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
