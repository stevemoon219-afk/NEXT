/**
 * NewsScroll — Ambient news overlay.
 * Shows a scrolling ticker at the top and an expandable full feed.
 */
import { useState, useEffect, useRef } from "react";
import { API } from "../api";
import { T, FONT_UI } from "../theme";
import { Button, IconButton } from "./shell/ui";

// Feeds send titles with HTML entities ("AT&amp;T"); show them as plain text.
const unescape = t => { const d = document.createElement("textarea"); d.innerHTML = t || ""; return d.value; };

const safeHref = u => /^https?:\/\//i.test(u || "") ? u : null;

export default function NewsScroll({ onClose }) {
  const [items, setItems]       = useState([]);
  const [loading, setLoading]   = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [tickerIdx, setTickerIdx] = useState(0);
  const tickerRef = useRef(null);

  const loadNews = async (force = false) => {
    setLoading(true);
    try {
      const r = await fetch(`${API}/news${force ? "?force=true" : ""}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      setItems((d.items || []).map(i => ({ ...i, title: unescape(i.title), summary: unescape(i.summary) })));
      setTickerIdx(0);
    } catch { /* backend offline or feed fetch failed */ }
    setLoading(false);
  };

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
    const x = Math.min(Math.max(64, e.clientX - d.dx), Math.max(64, window.innerWidth - d.w));
    const y = Math.min(Math.max(48, e.clientY - d.dy), Math.max(48, window.innerHeight - 60));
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
    const t = setTimeout(() => loadNews(false), 0);
    return () => clearTimeout(t);
  }, []);

  // Rotate ticker every 5s while collapsed
  useEffect(() => {
    if (!items.length || expanded) return;
    tickerRef.current = setInterval(() =>
      setTickerIdx(i => (i + 1) % items.length), 5000);
    return () => clearInterval(tickerRef.current);
  }, [items.length, expanded]);

  const current = items[tickerIdx];
  const currentHref = safeHref(current?.url);

  return (
    <div ref={boxRef} style={{
      position: "fixed", zIndex: 62,
      ...(pos ? { top: Math.min(pos.y, Math.max(48, window.innerHeight - 100)), left: Math.min(pos.x, Math.max(64, window.innerWidth - 260)), transform: "none" }
              : { top: 64, left: "calc(50% + 32px)", transform: "translateX(-50%)" }),
      width: "min(620px, calc(100vw - 96px))",
      borderRadius: T.radius, overflow: "hidden", fontFamily: FONT_UI,
      background: T.panelSolid, backdropFilter: T.blur,
      border: `1px solid ${T.border}`,
      boxShadow: "0 18px 50px rgba(0,0,0,0.45)",
      animation: "n-fadein 0.25s ease-out",
    }}>
      {/* Headline bar — drag handle */}
      <div onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}
        onDoubleClick={resetPos} title="Drag to move · double-click to reset" style={{
        display: "flex", alignItems: "center", gap: 10,
        padding: "8px 8px 8px 16px", cursor: dragging ? "grabbing" : "grab", userSelect: "none", touchAction: "none",
        borderBottom: expanded ? `1px solid ${T.borderSub}` : "none",
      }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: T.text, flexShrink: 0 }}>News</span>
        <div style={{ flex: 1, minWidth: 0, overflow: "hidden", display: "flex", gap: 8, alignItems: "baseline", fontSize: 13 }}>
          {loading ? <span style={{ color: T.textMuted }}>Loading…</span>
            : current ? (<>
              <span style={{ fontSize: 11.5, color: T.textSub, flexShrink: 0 }}>{current.source}</span>
              {currentHref ? (
                <a href={currentHref} target="_blank" rel="noopener noreferrer" className="ui-link"
                  style={{ color: T.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", textDecoration: "none" }}>
                  {current.title}
                </a>
              ) : (
                <span style={{ color: T.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{current.title}</span>
              )}
            </>) : <span style={{ color: T.textMuted }}>No news right now.</span>}
        </div>
        {expanded && <Button onClick={() => loadNews(true)} disabled={loading} style={{ padding: "4px 10px", fontSize: 12, flexShrink: 0 }}>Refresh</Button>}
        <Button onClick={() => setExpanded(e => !e)} style={{ padding: "4px 10px", fontSize: 12, flexShrink: 0 }}>{expanded ? "Less" : "More"}</Button>
        <IconButton icon="close" title="Close" onClick={onClose} />
      </div>

      {expanded && (
        <div style={{ maxHeight: "min(380px, calc(100vh - 200px))", overflowY: "auto" }}>
          {items.map((item, i) => {
            const href = safeHref(item.url);
            return (
              <div key={i} className="ui-row" style={{ padding: "11px 16px", borderBottom: i < items.length - 1 ? `1px solid ${T.borderSub}` : "none" }}>
                <div style={{ fontSize: 11.5, color: T.textSub, marginBottom: 3 }}>{item.source}</div>
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="ui-link"
                    style={{ display: "block", fontSize: 13.5, color: T.text, lineHeight: 1.45, textDecoration: "none" }}>
                    {item.title}
                  </a>
                ) : (
                  <div style={{ fontSize: 13.5, color: T.text, lineHeight: 1.45 }}>{item.title}</div>
                )}
                {item.summary && <div style={{ fontSize: 12.5, color: T.textSub, lineHeight: 1.45, marginTop: 3 }}>{item.summary.length > 140 ? item.summary.slice(0, 140).trimEnd() + "…" : item.summary}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
