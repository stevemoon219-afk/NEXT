/**
 * SchedulePanel — today's timeline: blocks on an hour grid, a line for now, and a quick add form.
 */
import { useState, useEffect, useRef } from "react";
import { T, FONT_UI, rgba, inputStyle } from "../theme";
import { Panel, Button, IconButton } from "./shell/ui";

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const HOUR_PX = 46;
const CATS = ["study", "exercise", "work", "rest", "meal", "social", "task"];
const CAT_COLORS = { study: T.blue, exercise: T.green, work: T.orange, rest: T.purple, meal: "#f97316", social: "#ec4899", task: T.cyan };

const toMin = t => { const [h, m] = (t || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
const currentMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };

export default function SchedulePanel({ blocks = [], conflicts = [], onClose, onAdd, onRemove }) {
  const [form, setForm] = useState({ label: "", start: "09:00", end: "10:00", category: "task" });
  const [showForm, setShowForm] = useState(false);
  const [now, setNow] = useState(currentMin);
  const scroller = useRef(null);

  // Open on the current time rather than midnight, and keep the line live.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = Math.max(0, (currentMin() / 60 - 2) * HOUR_PX);
    const t = setInterval(() => setNow(currentMin()), 60_000);
    return () => clearInterval(t);
  }, []);

  const invalidRange = form.start && form.end && toMin(form.end) <= toMin(form.start);

  const add = () => {
    if (!form.label.trim() || !form.start || !form.end || invalidRange) return;
    onAdd?.(form.label.trim(), form.start, form.end, form.category);
    setForm({ label: "", start: "09:00", end: "10:00", category: "task" });
    setShowForm(false);
  };

  return (
    <Panel title="Today" onClose={onClose}
      actions={<Button onClick={() => setShowForm(f => !f)} style={{ padding: "5px 11px", fontSize: 12 }}>{showForm ? "Cancel" : "Add"}</Button>}
      style={{ position: "fixed", top: 56, right: 16, bottom: 84, width: "min(360px, calc(100vw - 96px))", zIndex: 60 }}
      bodyStyle={{ padding: 0, display: "flex", flexDirection: "column" }}>

      {showForm && (
        <form onSubmit={e => { e.preventDefault(); add(); }} style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 8, borderBottom: `1px solid ${T.borderSub}` }}>
          <input placeholder="What is it?" value={form.label} autoFocus onChange={e => setForm(f => ({ ...f, label: e.target.value }))} style={inputStyle} />
          <div style={{ display: "flex", gap: 8 }}>
            <input type="time" value={form.start} onChange={e => setForm(f => ({ ...f, start: e.target.value }))} style={{ ...inputStyle, flex: 1, colorScheme: "dark" }} />
            <input type="time" value={form.end} onChange={e => setForm(f => ({ ...f, end: e.target.value }))} style={{ ...inputStyle, flex: 1, colorScheme: "dark" }} />
          </div>
          {invalidRange && <div style={{ fontSize: 11.5, color: T.orange }}>End time must be after start time.</div>}
          <div style={{ display: "flex", gap: 8 }}>
            <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} style={{ ...inputStyle, flex: 1, textTransform: "capitalize" }}>
              {CATS.map(c => <option key={c}>{c}</option>)}
            </select>
            <Button primary type="submit" disabled={!form.label.trim() || invalidRange}>Add block</Button>
          </div>
        </form>
      )}

      {conflicts.length > 0 && (
        <div style={{ padding: "8px 16px", fontSize: 12, color: T.orange, background: rgba(T.orange, 0.08), borderBottom: `1px solid ${T.borderSub}` }}>
          {conflicts.map((c, i) => <div key={i}>{c}</div>)}
        </div>
      )}

      <div ref={scroller} style={{ flex: 1, overflowY: "auto", fontFamily: FONT_UI }}>
        <div style={{ position: "relative", height: 24 * HOUR_PX, margin: "8px 16px 16px" }}>
          {HOURS.map(h => (
            <div key={h} style={{ position: "absolute", left: 0, right: 0, top: h * HOUR_PX, borderTop: `1px solid ${T.borderSub}` }}>
              <span style={{ position: "absolute", top: -7, left: 0, paddingRight: 6, background: "rgba(12,16,30,1)", fontSize: 10.5, color: T.textMuted, fontVariantNumeric: "tabular-nums" }}>
                {String(h).padStart(2, "0")}:00
              </span>
            </div>
          ))}

          <div style={{ position: "absolute", left: 40, right: 0, top: now / 60 * HOUR_PX, height: 1.5, background: T.red, zIndex: 2, pointerEvents: "none" }}>
            <i style={{ position: "absolute", left: -3, top: -2.5, width: 6, height: 6, borderRadius: "50%", background: T.red }} />
          </div>

          {blocks.map(b => {
            const color = CAT_COLORS[b.category] || T.cyan;
            const top = toMin(b.start) / 60 * HOUR_PX, height = Math.max(26, (toMin(b.end) - toMin(b.start)) / 60 * HOUR_PX);
            return (
              <div key={b.id}
                style={{ position: "absolute", left: 44, right: 0, top, height, borderRadius: 8, padding: "4px 4px 4px 9px", overflow: "hidden",
                  background: rgba(color, 0.16), borderLeft: `3px solid ${color}`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                <span style={{ fontSize: 12.5, color: T.text, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{b.label}</span>
                <span style={{ fontSize: 11, color: T.textSub, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{b.start}–{b.end}</span>
                <IconButton icon="close" title="Remove block" size={11} onClick={() => onRemove?.(b.id)} style={{ width: 20, height: 20 }} />
              </div>
            );
          })}
        </div>
      </div>

      {blocks.length === 0 && !showForm && (
        <div style={{ padding: "10px 16px 14px", fontSize: 12.5, color: T.textMuted, borderTop: `1px solid ${T.borderSub}` }}>
          Nothing planned. Press Add, or ask NEXT to plan your day.
        </div>
      )}
    </Panel>
  );
}
