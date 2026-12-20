/**
 * ResearchMonitor — compact glassmorphic research agent status card.
 * Shows depth, verified nodes, current query, and elapsed time.
 */
import { useState } from "react";

export default function ResearchMonitor({ status, results, onStart, onCancel, onClose }) {
  const [topic, setTopic] = useState("");
  const [depth, setDepth] = useState(3);

  const active   = status?.status === "active";
  const done     = status?.status === "done";
  const idle     = !status || status.status === "idle" || status.status === "cancelled";

  const handleStart = () => {
    if (topic.trim()) {
      onStart?.(topic.trim(), depth);
      setTopic("");
    }
  };

  return (
    <div style={{
      position: "fixed", top: 54, right: 20, width: 300, zIndex: 65,
      backdropFilter: "blur(20px) saturate(180%)",
      background: "rgba(3,8,23,0.88)",
      border: "1px solid rgba(6,182,212,0.25)",
      borderRadius: 12,
      boxShadow: "0 8px 32px rgba(6,182,212,0.1), inset 0 1px 0 rgba(255,255,255,0.04)",
    }}>
      {/* Header */}
      <div style={{ padding: "10px 14px", borderBottom: "1px solid rgba(6,182,212,0.12)",
        display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {active && (
            <div style={{ width: 7, height: 7, borderRadius: "50%", background: "#06b6d4",
              boxShadow: "0 0 6px #06b6d4", animation: "n-pulse 0.9s infinite" }} />
          )}
          <span style={{ fontSize: 8, letterSpacing: "0.2em", color: "#06b6d4", fontFamily: "monospace" }}>
            ◈ DEEP RESEARCH {active ? "ACTIVE" : done ? "COMPLETE" : "IDLE"}
          </span>
        </div>
        <button onClick={onClose} style={{
          width: 16, height: 16, borderRadius: "50%",
          background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)",
          color: "rgba(239,68,68,0.6)", cursor: "pointer", fontSize: 8,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>✕</button>
      </div>

      {/* Status bar when active */}
      {!idle && (
        <div style={{ padding: "10px 14px", borderBottom: "1px solid rgba(6,182,212,0.08)" }}>
          <div style={{ fontSize: 9, color: "#06b6d4", fontFamily: "monospace",
            marginBottom: 6, letterSpacing: "0.05em" }}>
            {status.topic}
          </div>

          {/* Metrics row */}
          <div style={{ display: "flex", gap: 12, marginBottom: 8 }}>
            {[
              ["DEPTH",    status.depth      || 0],
              ["NODES",    status.total_nodes || 0],
              ["VERIFIED", status.verified_nodes || 0],
              ["TIME",     `${status.elapsed_s || 0}s`],
            ].map(([l, v]) => (
              <div key={l} style={{ textAlign: "center" }}>
                <div style={{ fontSize: 12, color: "#06b6d4", fontFamily: "monospace",
                  fontWeight: 700 }}>{v}</div>
                <div style={{ fontSize: 6, color: "rgba(6,182,212,0.5)",
                  letterSpacing: "0.15em" }}>{l}</div>
              </div>
            ))}
          </div>

          {/* Progress bar */}
          <div style={{ height: 3, background: "rgba(6,182,212,0.08)", borderRadius: 2 }}>
            <div style={{
              height: "100%", borderRadius: 2,
              background: "#06b6d4",
              width: done ? "100%" : `${Math.min(95, ((status.verified_nodes || 0) / Math.max(1, status.total_nodes || 1)) * 100)}%`,
              transition: "width 0.5s",
              boxShadow: "0 0 6px #06b6d4",
            }} />
          </div>

          {/* Current query */}
          {status.current_query && (
            <div style={{ marginTop: 6, fontSize: 8, color: "rgba(6,182,212,0.5)",
              fontFamily: "monospace", fontStyle: "italic" }}>
              → {status.current_query.slice(0, 50)}
            </div>
          )}

          {active && (
            <button onClick={onCancel}
              style={{ marginTop: 8, fontSize: 7, letterSpacing: "0.12em",
                background: "none", cursor: "pointer",
                border: "1px solid rgba(239,68,68,0.25)",
                color: "rgba(239,68,68,0.6)",
                padding: "3px 10px", borderRadius: 2, fontFamily: "monospace" }}>
              CANCEL
            </button>
          )}
        </div>
      )}

      {/* Start form */}
      {(idle || done) && (
        <div style={{ padding: "10px 14px" }}>
          <input
            placeholder="Research topic…"
            value={topic}
            onChange={e => setTopic(e.target.value)}
            onKeyDown={e => e.key === "Enter" && handleStart()}
            style={{
              width: "100%", padding: "7px 10px",
              background: "rgba(6,182,212,0.05)",
              border: "1px solid rgba(6,182,212,0.15)",
              borderRadius: 6, color: "#06b6d4",
              fontFamily: "monospace", fontSize: 11, outline: "none",
              marginBottom: 8,
            }}
          />
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 7, color: "rgba(6,182,212,0.4)",
              fontFamily: "monospace" }}>DEPTH</span>
            {[1,2,3,4].map(d => (
              <button key={d} onClick={() => setDepth(d)} style={{
                width: 24, height: 24, borderRadius: 4,
                background: depth === d ? "rgba(6,182,212,0.2)" : "none",
                border: `1px solid rgba(6,182,212,${depth === d ? 0.5 : 0.15})`,
                color: depth === d ? "#06b6d4" : "rgba(6,182,212,0.4)",
                cursor: "pointer", fontSize: 10, fontFamily: "monospace",
              }}>{d}</button>
            ))}
            <button onClick={handleStart} style={{
              marginLeft: "auto", fontSize: 7, letterSpacing: "0.15em",
              background: "rgba(6,182,212,0.1)", cursor: "pointer",
              border: "1px solid rgba(6,182,212,0.35)",
              color: "#06b6d4", padding: "5px 12px",
              borderRadius: 4, fontFamily: "monospace",
            }}>INITIATE</button>
          </div>
        </div>
      )}

      {/* Research results tree */}
      {done && results?.nodes?.length > 0 && (
        <div style={{ maxHeight: 200, overflowY: "auto",
          borderTop: "1px solid rgba(6,182,212,0.1)", padding: "8px 14px" }}>
          {results.nodes.filter(n => n.status === "done").map(n => (
            <div key={n.id} style={{
              paddingLeft: n.depth * 12,
              paddingBottom: 4, marginBottom: 4,
              borderBottom: "1px solid rgba(6,182,212,0.06)",
            }}>
              <div style={{ fontSize: 9, color: "#06b6d4", fontFamily: "monospace" }}>
                {"·".repeat(n.depth + 1)} {n.query.slice(0, 40)}
              </div>
              {n.summary && (
                <div style={{ fontSize: 8, color: "rgba(6,182,212,0.5)",
                  fontFamily: "monospace", marginTop: 2, lineHeight: 1.4 }}>
                  {n.summary.slice(0, 100)}…
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
