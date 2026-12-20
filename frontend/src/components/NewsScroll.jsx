/**
 * NewsScroll — Ambient news overlay.
 * Shows a scrolling ticker at the top and an expandable full feed.
 */
import { useState, useEffect, useRef } from "react";
import { API } from "../api";

export default function NewsScroll({ onClose }) {
  const [items, setItems]       = useState([]);
  const [loading, setLoading]   = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [tickerIdx, setTickerIdx] = useState(0);
  const tickerRef = useRef(null);

  // ── Draggable position (persisted). null = default centered spot under the banner.
  const POS_KEY = "next_news_pos";
  const [pos, setPos] = useState(() => { try { return JSON.parse(localStorage.getItem(POS_KEY)); } catch { return null; } });
  const boxRef  = useRef(null);
  const dragRef = useRef(null);   // { dx, dy } offset of pointer from the panel's top-left
  const [dragging, setDragging] = useState(false);
  const onDragStart = e => {
    if (e.button !== 0 || e.target.closest("button, a")) return;   // buttons still work
    const r = boxRef.current.getBoundingClientRect();
    dragRef.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    e.preventDefault();
  };
  const onDragMove = e => {
    const d = dragRef.current; if (!d) return;
    const x = Math.min(Math.max(58, e.clientX - d.dx), window.innerWidth - d.w);
    const y = Math.min(Math.max(44, e.clientY - d.dy), window.innerHeight - 60);
    setPos({ x, y });
  };
  const onDragEnd = e => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    setPos(p => { try { localStorage.setItem(POS_KEY, JSON.stringify(p)); } catch { /* ignore */ } return p; });
  };
  const resetPos = () => { setPos(null); try { localStorage.removeItem(POS_KEY); } catch { /* ignore */ } };

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API}/news`);
        const d = await r.json();
        setItems(d.items || []);
      } catch {}
      setLoading(false);
    })();
  }, []);

  // Rotate ticker every 5s
  useEffect(() => {
    if (!items.length) return;
    tickerRef.current = setInterval(() =>
      setTickerIdx(i => (i + 1) % items.length), 5000);
    return () => clearInterval(tickerRef.current);
  }, [items.length]);

  const SOURCE_COLORS = {
    "Hacker News":  "#f59e0b",
    "Ars Technica": "#ef4444",
    "Wired":        "#0ea5e9",
    "BBC Tech":     "#dc2626",
    "The Verge":    "#a855f7",
  };

  const current = items[tickerIdx];

  return (
    <div ref={boxRef} style={{
      // Default: centered over the core just under the banner. Drag the ticker bar to move it
      // anywhere (position remembered); double-click the bar to snap back.
      position: "fixed", zIndex: 62,
      ...(pos ? { top: pos.y, left: pos.x, transform: "none" } : { top: 96, left: "calc(50% + 29px)", transform: "translateX(-50%)" }),
      width: "min(640px, calc(100vw - 58px - 2 * 445px))", minWidth: 400,
      borderRadius: 10, overflow: "hidden",
      border: "1px solid rgba(245,158,11,0.22)",
      boxShadow: "0 12px 40px rgba(0,0,0,0.45)",
      animation: "n-fadein 0.25s ease-out",
    }}>
      {/* Ticker bar — drag handle */}
      <div onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}
        onDoubleClick={resetPos} title="Drag to move · double-click to reset" style={{
        display: "flex", alignItems: "center", gap: 10,
        padding: "6px 16px", cursor: dragging ? "grabbing" : "grab", userSelect: "none", touchAction: "none",
        backdropFilter: "blur(20px) saturate(180%)",
        background: "rgba(3,8,23,0.85)",
        borderBottom: "1px solid rgba(245,158,11,0.2)",
      }}>
        <span style={{ fontSize: 7, letterSpacing: "0.2em", color: "#f59e0b",
          fontFamily: "monospace", flexShrink: 0 }}>◈ LIVE FEED</span>

        {loading ? (
          <span style={{ fontSize: 8, color: "rgba(245,158,11,0.4)", fontFamily: "monospace" }}>
            FETCHING…
          </span>
        ) : current ? (
          <div style={{ flex: 1, overflow: "hidden", display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{
              fontSize: 8, color: SOURCE_COLORS[current.source] || "#f59e0b",
              fontFamily: "monospace", flexShrink: 0, letterSpacing: "0.1em",
            }}>[{current.source}]</span>
            <span style={{
              fontSize: 9, color: "rgba(255,255,255,0.75)", fontFamily: "monospace",
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            }}>{current.title}</span>
          </div>
        ) : (
          <span style={{ fontSize: 8, color: "rgba(245,158,11,0.4)", fontFamily: "monospace" }}>
            NO FEED DATA
          </span>
        )}

        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          <button onClick={() => setExpanded(e => !e)} style={smBtn}>
            {expanded ? "COLLAPSE" : "EXPAND"}
          </button>
          <button onClick={onClose} style={{
            width: 16, height: 16, borderRadius: "50%",
            background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)",
            color: "rgba(239,68,68,0.6)", cursor: "pointer", fontSize: 7,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>✕</button>
        </div>
      </div>

      {/* Expanded full feed */}
      {expanded && (
        <div style={{
          maxHeight: 360, overflowY: "auto",
          backdropFilter: "blur(20px) saturate(180%)",
          background: "rgba(3,8,23,0.92)",
          borderBottom: "1px solid rgba(245,158,11,0.15)",
        }}>
          {items.map((item, i) => (
            <div key={i} style={{
              padding: "10px 16px",
              borderBottom: "1px solid rgba(245,158,11,0.07)",
              display: "flex", gap: 12, alignItems: "flex-start",
            }}>
              <span style={{
                fontSize: 7, color: SOURCE_COLORS[item.source] || "#f59e0b",
                fontFamily: "monospace", flexShrink: 0, paddingTop: 2,
                letterSpacing: "0.08em",
              }}>{item.source}</span>
              <div>
                <div style={{ fontSize: 10, color: "rgba(255,255,255,0.85)",
                  fontFamily: "monospace", lineHeight: 1.4, marginBottom: 3 }}>
                  {item.title}
                </div>
                {item.summary && (
                  <div style={{ fontSize: 8, color: "rgba(255,255,255,0.4)",
                    fontFamily: "monospace", lineHeight: 1.4 }}>
                    {item.summary.slice(0, 120)}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const smBtn = {
  fontSize: 7, letterSpacing: "0.12em", background: "none", cursor: "pointer",
  border: "1px solid rgba(245,158,11,0.25)", color: "rgba(245,158,11,0.6)",
  padding: "2px 7px", borderRadius: 2, fontFamily: "monospace",
};
