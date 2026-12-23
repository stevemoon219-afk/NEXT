/**
 * ResearchMonitor — deep research: start a topic, watch progress, read the findings.
 */
import { useState } from "react";
import { T, FONT_UI, rgba } from "../theme";
import Icon from "./shell/Icon";
import { Panel, Button, inputStyle } from "./shell/ui";

export default function ResearchMonitor({ status, results, onStart, onCancel, onClose }) {
  const [topic, setTopic] = useState("");
  const [depth, setDepth] = useState(3);

  const active   = status?.status === "active";
  const done     = status?.status === "done";
  const idle     = !status || status.status === "idle" || status.status === "cancelled";
  const acc      = T.purple;

  const handleStart = () => {
    if (topic.trim()) {
      onStart?.(topic.trim(), depth);
      setTopic("");
    }
  };
  const pct = done ? 100 : Math.min(95, ((status?.verified_nodes || 0) / Math.max(1, status?.total_nodes || 1)) * 100);

  return (
    <Panel title={active ? "Researching…" : done ? "Research done" : "Deep research"} onClose={onClose}
      style={{ position: "fixed", top: 56, right: 16, width: 340, zIndex: 65 }}>
      {!idle && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 14, color: T.text, marginBottom: 10 }}>{status.topic}</div>
          <div style={{ display: "flex", gap: 18, marginBottom: 10, fontSize: 11.5, color: T.textSub }}>
            {[["Depth", status.depth || 0], ["Sources", status.total_nodes || 0], ["Checked", status.verified_nodes || 0], ["Time", `${status.elapsed_s || 0}s`]].map(([l, v]) => (
              <div key={l}><div style={{ fontSize: 15, color: T.text, fontVariantNumeric: "tabular-nums" }}>{v}</div>{l}</div>
            ))}
          </div>
          <div style={{ height: 3, background: "rgba(255,255,255,0.06)", borderRadius: 2 }}>
            <div style={{ height: "100%", borderRadius: 2, background: acc, width: `${pct}%`, transition: "width 0.5s" }} />
          </div>
          {status.current_query && <div style={{ marginTop: 8, fontSize: 12, color: T.textMuted }}>{status.current_query.slice(0, 70)}</div>}
          {active && <Button onClick={onCancel} style={{ marginTop: 12 }}>Cancel</Button>}
        </div>
      )}

      {(idle || done) && (
        <div>
          <input placeholder="What should I research?" value={topic} onChange={e => setTopic(e.target.value)}
            onKeyDown={e => e.key === "Enter" && handleStart()} style={{ ...inputStyle, marginBottom: 10 }} />
          <div style={{ display: "flex", gap: 6, alignItems: "center", fontFamily: FONT_UI }}>
            <span style={{ fontSize: 12, color: T.textSub, marginRight: 4 }}>Depth</span>
            {[1, 2, 3, 4].map(d => (
              <button key={d} onClick={() => setDepth(d)} aria-pressed={depth === d} style={{
                width: 28, height: 28, borderRadius: 8, border: "none", cursor: "pointer", fontSize: 12.5, fontFamily: FONT_UI,
                background: depth === d ? rgba(acc, 0.2) : "rgba(255,255,255,0.04)", color: depth === d ? T.text : T.textSub,
              }}>{d}</button>
            ))}
            <Button primary onClick={handleStart} disabled={!topic.trim()} style={{ marginLeft: "auto" }}>Start</Button>
          </div>
        </div>
      )}

      {done && results?.nodes?.length > 0 && (
        <div style={{ maxHeight: 240, overflowY: "auto", marginTop: 14, borderTop: `1px solid ${T.borderSub}`, paddingTop: 10 }}>
          {results.nodes.filter(n => n.status === "done").map(n => (
            <div key={n.id} style={{ paddingLeft: n.depth * 12, marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 6, fontSize: 12.5, color: T.text }}>
                <Icon name="check" size={14} color={T.green} style={{ marginTop: 2 }} />{n.query.slice(0, 60)}
              </div>
              {n.summary && <div style={{ fontSize: 12, color: T.textSub, marginTop: 3, marginLeft: 20, lineHeight: 1.45 }}>{n.summary.slice(0, 140)}…</div>}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
