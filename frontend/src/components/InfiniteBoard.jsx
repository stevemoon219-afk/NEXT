/**
 * InfiniteBoard — tldraw infinite canvas overlay.
 * Supports freehand drawing, shapes, text, and sticky notes.
 */
import { Tldraw } from "@tldraw/tldraw";
import "@tldraw/tldraw/tldraw.css";

export default function InfiniteBoard({ onClose }) {
  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 75,
      display: "flex", flexDirection: "column",
    }}>
      {/* Header */}
      <div style={{
        flexShrink: 0, height: 40,
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "0 16px",
        backdropFilter: "blur(20px)",
        background: "rgba(3,8,23,0.9)",
        borderBottom: "1px solid rgba(249,115,22,0.2)",
        zIndex: 1,
      }}>
        <span style={{ fontSize: 8, letterSpacing: "0.25em", color: "#f97316",
          fontFamily: "'Orbitron',monospace", fontWeight: 700 }}>
          ◈ INFINITE BOARD
        </span>
        <button onClick={onClose} style={{
          width: 22, height: 22, borderRadius: "50%",
          background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)",
          color: "rgba(239,68,68,0.6)", cursor: "pointer", fontSize: 10,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>✕</button>
      </div>

      {/* Canvas */}
      <div style={{ flex: 1, position: "relative" }}>
        <Tldraw
          persistenceKey="next-infinite-board"
          autoFocus
        />
      </div>
    </div>
  );
}
