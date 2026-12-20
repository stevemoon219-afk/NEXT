/**
 * SchedulePanel — 24-hour dynamic timeline overlay.
 * Shows time blocks as colored bars on a vertical timeline.
 */
import { useState } from "react";

const HOURS = Array.from({ length: 24 }, (_, i) => i);

function timeToFrac(t) {
  // "HH:MM" → fraction 0..1
  const [h, m] = t.split(":").map(Number);
  return (h * 60 + (m || 0)) / (24 * 60);
}

function nowFrac() {
  const n = new Date();
  return (n.getHours() * 60 + n.getMinutes()) / (24 * 60);
}

export default function SchedulePanel({ blocks = [], conflicts = [], onClose, onAdd, onRemove }) {
  const [form, setForm] = useState({ label: "", start: "09:00", end: "10:00", category: "task" });
  const [showForm, setShowForm] = useState(false);

  const CATS = ["study","exercise","work","rest","meal","social","task"];
  const CAT_COLORS = {
    study:"#3b82f6", exercise:"#10b981", work:"#f59e0b",
    rest:"#8b5cf6", meal:"#f97316", social:"#ec4899", task:"#0ea5e9",
  };

  const nf = nowFrac();

  return (
    <div style={{
      position: "fixed", top: 44, right: 0, bottom: 92, width: 340,
      zIndex: 60, display: "flex", flexDirection: "column",
      backdropFilter: "blur(20px) saturate(180%)",
      background: "rgba(3,8,23,0.88)",
      border: "1px solid rgba(16,185,129,0.2)",
      boxShadow: "-8px 0 32px rgba(16,185,129,0.08)",
    }}>
      {/* Header */}
      <div style={{ padding: "10px 14px", borderBottom: "1px solid rgba(16,185,129,0.12)",
        display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 8, letterSpacing: "0.25em", color: "#10b981", fontFamily: "monospace" }}>
          ◈ DAY SCHEDULE
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={() => setShowForm(f => !f)} style={smBtn("#10b981")}>+ ADD</button>
          <button onClick={onClose} style={{
            width: 18, height: 18, borderRadius: "50%",
            background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)",
            color: "rgba(239,68,68,0.6)", cursor: "pointer", fontSize: 9,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>✕</button>
        </div>
      </div>

      {/* Add block form */}
      {showForm && (
        <div style={{ padding: "10px 14px", borderBottom: "1px solid rgba(16,185,129,0.1)",
          display: "flex", flexDirection: "column", gap: 6 }}>
          <input placeholder="Label" value={form.label}
            onChange={e => setForm(f => ({ ...f, label: e.target.value }))}
            style={inputStyle} />
          <div style={{ display: "flex", gap: 6 }}>
            <input type="time" value={form.start}
              onChange={e => setForm(f => ({ ...f, start: e.target.value }))}
              style={{ ...inputStyle, flex: 1 }} />
            <input type="time" value={form.end}
              onChange={e => setForm(f => ({ ...f, end: e.target.value }))}
              style={{ ...inputStyle, flex: 1 }} />
          </div>
          <select value={form.category}
            onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
            style={{ ...inputStyle, textTransform: "capitalize" }}>
            {CATS.map(c => <option key={c}>{c}</option>)}
          </select>
          <button
            onClick={() => {
              if (form.label && form.start && form.end) {
                onAdd?.(form.label, form.start, form.end, form.category);
                setForm({ label: "", start: "09:00", end: "10:00", category: "task" });
                setShowForm(false);
              }
            }}
            style={{ ...smBtn("#10b981"), width: "100%", padding: "6px 0" }}
          >COMMIT BLOCK</button>
        </div>
      )}

      {/* Conflicts */}
      {conflicts.length > 0 && (
        <div style={{ padding: "6px 14px", background: "rgba(239,68,68,0.06)",
          borderBottom: "1px solid rgba(239,68,68,0.1)" }}>
          {conflicts.map((c, i) => (
            <div key={i} style={{ fontSize: 8, color: "rgba(239,68,68,0.8)", letterSpacing: "0.05em" }}>
              ⚠ {c}
            </div>
          ))}
        </div>
      )}

      {/* Timeline */}
      <div style={{ flex: 1, overflowY: "auto", position: "relative", padding: "0 14px 20px" }}>
        {/* Hour grid */}
        {HOURS.map(h => (
          <div key={h} style={{
            position: "absolute", left: 14, right: 14,
            top: `${(h / 24) * 100}%`,
            borderTop: "1px solid rgba(14,165,233,0.06)",
            display: "flex", alignItems: "flex-start", paddingTop: 2,
          }}>
            <span style={{ fontSize: 7, color: "rgba(14,165,233,0.25)",
              fontFamily: "monospace", minWidth: 28 }}>
              {String(h).padStart(2, "0")}:00
            </span>
          </div>
        ))}

        {/* Now line */}
        <div style={{
          position: "absolute", left: 42, right: 14,
          top: `${nf * 100}%`,
          height: 2, background: "#ef4444",
          boxShadow: "0 0 8px #ef4444",
        }} />

        {/* Blocks */}
        {blocks.map(b => {
          const top    = timeToFrac(b.start) * 100;
          const height = Math.max(2, (timeToFrac(b.end) - timeToFrac(b.start)) * 100);
          const color  = CAT_COLORS[b.category] || "#0ea5e9";
          return (
            <div key={b.id} style={{
              position: "absolute", left: 42, right: 14,
              top: `${top}%`, height: `${height}%`, minHeight: 18,
              background: `rgba(${hexRgb(color)}, 0.12)`,
              border: `1px solid rgba(${hexRgb(color)}, 0.4)`,
              borderRadius: 4, padding: "2px 6px",
              display: "flex", alignItems: "center", justifyContent: "space-between",
              cursor: "pointer", overflow: "hidden",
            }}
            onClick={() => onRemove?.(b.id)}>
              <span style={{ fontSize: 9, color, fontFamily: "monospace",
                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {b.label}
              </span>
              <span style={{ fontSize: 7, color: `rgba(${hexRgb(color)},0.6)`, flexShrink: 0 }}>
                {b.start}
              </span>
            </div>
          );
        })}

        {/* Empty state */}
        {blocks.length === 0 && (
          <div style={{ paddingTop: 60, textAlign: "center",
            fontSize: 8, color: "rgba(16,185,129,0.3)", letterSpacing: "0.15em" }}>
            NO BLOCKS SCHEDULED
          </div>
        )}
      </div>
    </div>
  );
}

function hexRgb(hex) {
  const h = hex.replace("#", "");
  const n = parseInt(h, 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}

const inputStyle = {
  background: "rgba(14,165,233,0.05)", border: "1px solid rgba(14,165,233,0.15)",
  borderRadius: 4, color: "#0ea5e9", fontFamily: "monospace", fontSize: 10,
  padding: "5px 8px", outline: "none", width: "100%",
};

const smBtn = color => ({
  fontSize: 7, letterSpacing: "0.15em", background: "none", cursor: "pointer",
  border: `1px solid rgba(${hexRgb(color)}, 0.3)`,
  color: `rgba(${hexRgb(color)}, 0.7)`,
  padding: "3px 8px", borderRadius: 2, fontFamily: "monospace",
});
