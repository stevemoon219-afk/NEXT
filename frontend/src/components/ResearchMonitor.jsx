/**
 * ResearchMonitor — deep research: start a topic, watch progress, read the findings.
 */
import { useState } from "react";
import { T, FONT_UI, rgba, inputStyle } from "../theme";
import Icon from "./shell/Icon";
import { Panel, Button } from "./shell/ui";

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
  const doneNodes = (results?.nodes || []).filter(n => n.status === "done");
  const failedCount = (results?.nodes || []).filter(n => n.status === "failed").length;

  return (
    <Panel title={active ? "Researching…" : done ? "Research complete" : "Deep research"} onClose={onClose}
      style={{ position: "fixed", top: 56, right: 16, width: "min(360px, calc(100vw - 96px))", maxHeight: "calc(100vh - 144px)", zIndex: 65 }}>
      {!idle && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 14, color: T.text, marginBottom: 10, wordBreak: "break-word" }}>{status.topic}</div>
          <div style={{ display: "flex", gap: 18, marginBottom: 10, fontSize: 11.5, color: T.textSub }}>
            {[["Depth", status.depth || 0], ["Sources", status.total_nodes || 0], ["Checked", status.verified_nodes || 0], ["Time", `${status.elapsed_s || 0}s`]].map(([l, v]) => (
              <div key={l}><div style={{ fontSize: 15, color: T.text, fontVariantNumeric: "tabular-nums" }}>{v}</div>{l}</div>
            ))}
          </div>
          <div style={{ height: 3, background: "rgba(255,255,255,0.08)", borderRadius: 2, overflow: "hidden" }}>
            <div style={{ height: "100%", borderRadius: 2, background: done && doneNodes.length === 0 ? T.orange : acc, width: `${pct}%`, transition: "width 0.5s" }} />
          </div>
          {status.current_query && active && <div style={{ marginTop: 8, fontSize: 12, color: T.textMuted }}>{status.current_query.slice(0, 80)}</div>}
          {active && <Button onClick={onCancel} style={{ marginTop: 12 }}>Cancel</Button>}
        </div>
      )}

      {(idle || done) && (
        <form onSubmit={e => { e.preventDefault(); handleStart(); }}>
          <input placeholder="What should I research?" value={topic} onChange={e => setTopic(e.target.value)}
            style={{ ...inputStyle, marginBottom: 10 }} />
          <div style={{ display: "flex", gap: 6, alignItems: "center", fontFamily: FONT_UI }}>
            <span style={{ fontSize: 12, color: T.textSub, marginRight: 4 }}>Depth</span>
            {[1, 2, 3, 4].map(d => (
              <button type="button" key={d} onClick={() => setDepth(d)} aria-pressed={depth === d} style={{
                width: 28, height: 28, borderRadius: 8, border: "none", cursor: "pointer", fontSize: 12.5, fontFamily: FONT_UI,
                background: depth === d ? rgba(acc, 0.22) : "rgba(255,255,255,0.05)", color: depth === d ? T.text : T.textSub,
              }}>{d}</button>
            ))}
            <Button primary type="submit" disabled={!topic.trim()} style={{ marginLeft: "auto" }}>Start</Button>
          </div>
        </form>
      )}

      {done && (
        <div style={{ maxHeight: 260, overflowY: "auto", marginTop: 14, borderTop: `1px solid ${T.borderSub}`, paddingTop: 10 }}>
          {doneNodes.length === 0 ? (
            <div style={{ fontSize: 12.5, color: T.textMuted, lineHeight: 1.5 }}>
              No sources were returned{failedCount ? ` (${failedCount} failed lookup${failedCount > 1 ? "s" : ""})` : ""}. Try a broader query.
            </div>
          ) : (
            doneNodes.map(n => (
              <div key={n.id} style={{ paddingLeft: Math.min(n.depth, 3) * 12, marginBottom: 10 }}>
                <div style={{ display: "flex", gap: 6, fontSize: 12.5, color: T.text }}>
                  <Icon name="check" size={14} color={T.green} style={{ marginTop: 2 }} />
                  <span>{n.query.slice(0, 72)}</span>
                </div>
                {n.summary && <div style={{ fontSize: 12, color: T.textSub, marginTop: 3, marginLeft: 20, lineHeight: 1.45 }}>{n.summary.slice(0, 160)}{n.summary.length > 160 ? "…" : ""}</div>}
              </div>
            ))
          )}
        </div>
      )}
    </Panel>
  );
}
