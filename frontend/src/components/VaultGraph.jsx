/**
 * VaultGraph — Obsidian-style knowledge graph inside NEXT (replaces the heavy holographic MindMap).
 *
 *  • Nodes = notes in the Obsidian vault, edges = [[wikilinks]] / md links / shared tags
 *    (source "next" shows NEXT's own concept graph instead).
 *  • 2D (canvas, exactly like Obsidian's graph view) or 3D (WebGL, plain colored spheres —
 *    no bloom, no post-processing, no CSS2D labels). Both idle after the layout settles.
 *  • Click a note → side panel with its text and an "Open in Obsidian" button.
 */
import { useEffect, useRef, useState, useCallback } from "react";
import ForceGraph2D from "force-graph";
import ForceGraph3D from "3d-force-graph";
import { API } from "../api";
import { T, FONT_UI, FONT_MONO, rgba, inputStyle } from "../theme";
import { Panel, Button, IconButton } from "./shell/ui";
import Icon from "./shell/Icon";

const PALETTE = ["#4f8cff", "#22e39a", "#a86bff", "#ffb547", "#22d3ee", "#ff5d6c", "#f472b6", "#84cc16"];
const PREFS_KEY = "next_vault_graph_prefs";
const NEXT_GRAPH = {
  nodes: [["NEXT", "core"], ["Memory", "data"], ["Tools", "data"], ["Research", "agent"], ["Schedule", "time"], ["Learning", "teach"], ["Vision", "agent"], ["Voice", "data"], ["Whiteboard", "teach"], ["News", "time"]].map(([id, folder]) => ({ id, name: id, folder, degree: 1 })),
  links: [["NEXT","Memory"],["NEXT","Tools"],["NEXT","Research"],["NEXT","Schedule"],["NEXT","Learning"],["NEXT","Vision"],["NEXT","Voice"],["Learning","Whiteboard"],["Tools","News"],["Research","Memory"],["Schedule","Learning"]].map(([s, t]) => ({ source: s, target: t, kind: "link" })),
  folders: ["core", "data", "agent", "time", "teach"],
};
const loadPrefs = () => { try { return { mode: "2d", source: "vault", labels: true, tags: true, folders: true, ...(JSON.parse(localStorage.getItem(PREFS_KEY)) || {}) }; } catch { return { mode: "2d", source: "vault", labels: true, tags: true, folders: true }; } };

export default function VaultGraph({ accent, onClose }) {
  const mountRef = useRef(null);
  const graphRef = useRef(null);
  const queryRef = useRef("");
  const selectedRef = useRef(null);
  const [prefs, setPrefsState] = useState(loadPrefs);
  const setPrefs = useCallback(patch => setPrefsState(p => { const n = { ...p, ...patch }; try { localStorage.setItem(PREFS_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; }), []);
  const [data, setData] = useState(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState(null);
  const [error, setError] = useState("");
  const colorOf = useCallback((folder, folders) => PALETTE[Math.max(0, folders.indexOf(folder)) % PALETTE.length], []);

  useEffect(() => { queryRef.current = query.trim().toLowerCase(); }, [query]);
  useEffect(() => { selectedRef.current = selected; }, [selected]);

  // ── data ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    let dead = false;
    if (prefs.source === "next") {
      const t = setTimeout(() => { if (!dead) { setError(""); setData(NEXT_GRAPH); } }, 0);
      return () => { dead = true; clearTimeout(t); };
    }
    fetch(`${API}/vault/graph`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(g => { if (!dead) { setError(""); setData(g); } })
      .catch(e => { if (!dead) setError(e.message || String(e)); });
    return () => { dead = true; };
  }, [prefs.source]);

  const loadNote = useCallback(n => {
    if (prefs.source !== "vault") return;
    setNote(null);
    fetch(`${API}/vault/note?path=${encodeURIComponent(n.path)}`)
      .then(r => r.json())
      .then(setNote)
      .catch(() => setNote({ content: "Could not load note." }));
  }, [prefs.source]);

  // ── graph instance (rebuilt when data / mode / filter toggles change) ─────
  useEffect(() => {
    const el = mountRef.current;
    if (!el || !data) return;
    const folders = data.folders || [];
    const nodes = data.nodes.filter(n => prefs.folders || n.kind !== "folder").map(n => ({ ...n }));
    const ids = new Set(nodes.map(n => n.id));
    const visible = data.links.filter(l => (prefs.tags || l.kind !== "tag") && (prefs.folders || l.kind !== "folder") && ids.has(l.source) && ids.has(l.target));
    const links = visible.map(l => ({ ...l }));
    const match = n => {
      const q = queryRef.current;
      return !q || n.name.toLowerCase().includes(q) || (n.tags || []).some(t => t.toLowerCase().includes(q));
    };
    const size = n => n.kind === "folder" ? 1.6 : 2 + Math.min(10, Math.sqrt(n.degree || 0) * 1.6);

    const common = g => g
      .graphData({ nodes, links })
      .backgroundColor("rgba(0,0,0,0)")
      .nodeId("id").nodeLabel(n => n.kind === "folder" ? n.id.slice(7) : `${n.name}${n.folder ? ` · ${n.folder}` : ""}${n.degree ? ` · ${n.degree} links` : ""}`)
      .nodeColor(n => {
        const q = queryRef.current;
        const sel = selectedRef.current;
        return (q && !match(n)) ? "rgba(120,130,160,0.16)" : (sel === n.id ? "#ffffff" : n.kind === "folder" ? rgba(colorOf(n.folder, folders), 0.45) : colorOf(n.folder, folders));
      })
      .linkColor(l => l.kind === "tag" ? "rgba(168,107,255,0.28)" : l.kind === "folder" ? "rgba(160,180,230,0.10)" : "rgba(160,180,230,0.34)")
      .onNodeClick(n => {
        if (n.kind === "folder") { setSelected(null); setNote(null); return; }
        setSelected(n.id);
        setSearchOpen(false);
        loadNote(n);
      })
      .onBackgroundClick(() => { setSelected(null); setNote(null); setSearchOpen(false); })
      .cooldownTicks(prefs.mode === "3d" ? 120 : 200)
      .d3AlphaDecay(0.03).d3VelocityDecay(0.3);

    let g;
    if (prefs.mode === "3d") {
      g = new ForceGraph3D(el, { controlType: "orbit", rendererConfig: { antialias: false, powerPreference: "high-performance" } });
      common(g).nodeVal(n => size(n) * 0.8).nodeOpacity(0.92).nodeResolution(10)
        .linkOpacity(0.35).linkWidth(0).showNavInfo(false).warmupTicks(40);
      g.renderer().setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      g.cameraPosition({ z: Math.max(260, nodes.length * 3) });
    } else {
      g = new ForceGraph2D(el);
      common(g).nodeVal(size).nodeRelSize(1).linkWidth(l => l.kind === "tag" ? 0.6 : 1)
        .nodeCanvasObjectMode(() => "after")
        .nodeCanvasObject((n, ctx, scale) => {
          const sel = selectedRef.current;
          const q = queryRef.current;
          if (!prefs.labels && sel !== n.id) return;
          if (n.kind === "folder" ? scale < 0.9 : (scale < 1.6 && (n.degree || 0) < 3 && sel !== n.id && !(q && match(n)))) return;
          const label = n.name.length > 28 ? n.name.slice(0, 27) + "…" : n.name;
          const fs = (sel === n.id ? 12.5 : 11) / scale;
          ctx.font = `${fs}px Inter, sans-serif`;
          ctx.textAlign = "center"; ctx.textBaseline = "top";
          ctx.fillStyle = (q && !match(n)) ? "rgba(200,210,240,0.16)" : (sel === n.id ? "#fff" : "rgba(225,232,252,0.8)");
          ctx.fillText(label, n.x, n.y + size(n) + 2);
        })
        .d3Force("charge").strength(-60);
      g.zoom(nodes.length > 120 ? 1.1 : 1.8, 0);
    }
    g.width(el.clientWidth).height(el.clientHeight);
    graphRef.current = g;
    const ro = new ResizeObserver(() => g.width(el.clientWidth).height(el.clientHeight));
    ro.observe(el);
    return () => { ro.disconnect(); try { g._destructor?.(); } catch { /* ignore */ } el.innerHTML = ""; graphRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, prefs.mode, prefs.tags, prefs.labels, prefs.folders]);

  // Repaint cleanly when search query or selection changes (callbacks read fresh refs).
  useEffect(() => {
    const g = graphRef.current;
    if (!g) return;
    if (typeof g.nodeColor === "function") g.nodeColor(g.nodeColor());
    if (typeof g.refresh === "function") g.refresh();
  }, [query, selected]);

  const zoomTo = id => {
    const g = graphRef.current;
    const n = g?.graphData().nodes.find(x => x.id === id);
    if (!n) return;
    if (prefs.mode === "3d") g.cameraPosition({ x: n.x * 1.4, y: n.y * 1.4, z: (n.z || 0) * 1.4 + 120 }, n, 800);
    else { g.centerAt(n.x, n.y, 600); g.zoom(3, 600); }
  };
  const results = (data?.nodes || []).filter(n => query.trim() && n.kind !== "folder" && n.name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8);
  const selNode = data?.nodes.find(n => n.id === selected);
  const folders = data?.folders || [];

  return (
    <div style={{ position: "fixed", top: 48, left: 64, right: 0, bottom: 72, zIndex: 70, background: T.bg, fontFamily: FONT_UI, animation: "n-center-in 0.25s ease-out" }}>
      <div ref={mountRef} style={{ position: "absolute", inset: 0 }} />

      {/* toolbar */}
      <div style={{ position: "absolute", top: 12, left: 16, right: 16, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, pointerEvents: "none" }}>
        <div style={{ pointerEvents: "auto", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "6px 10px", background: T.panelSolid, backdropFilter: T.blur, border: `1px solid ${T.border}`, borderRadius: 12 }}>
          <Icon name="map3d" size={15} color={accent} />
          <span style={{ fontSize: 12.5, fontWeight: 500, color: T.text }}>
            {prefs.source === "vault" ? `Vault · ${data?.nodes.filter(n => n.kind !== "folder").length ?? "…"} notes` : "NEXT concepts"}
          </span>
          <Seg value={prefs.source} opts={[["vault", "Obsidian"], ["next", "NEXT"]]} onChange={v => { setSelected(null); setNote(null); setPrefs({ source: v }); }} />
          <Seg value={prefs.mode} opts={[["2d", "2D"], ["3d", "3D"]]} onChange={v => setPrefs({ mode: v })} />
          <Tog on={prefs.labels} label="Labels" onChange={v => setPrefs({ labels: v })} />
          <Tog on={prefs.tags} label="Tags" onChange={v => setPrefs({ tags: v })} />
          <Tog on={prefs.folders} label="Folders" onChange={v => setPrefs({ folders: v })} />
        </div>
        <div style={{ pointerEvents: "auto", position: "relative" }}>
          <input value={query} onFocus={() => setSearchOpen(true)}
            onChange={e => { setQuery(e.target.value); setSearchOpen(true); }}
            placeholder="Search notes…"
            style={{ ...inputStyle, width: 200, padding: "7px 11px", fontSize: 12.5, background: T.panelSolid, backdropFilter: T.blur }} />
          {searchOpen && results.length > 0 && (
            <div style={{ position: "absolute", top: 38, left: 0, width: 260, background: T.panelSolid, backdropFilter: T.blur, border: `1px solid ${T.border}`, borderRadius: 10, overflow: "hidden", boxShadow: "0 14px 36px rgba(0,0,0,0.45)" }}>
              {results.map(n => (
                <div key={n.id} className="ui-row" onClick={() => { setSelected(n.id); setSearchOpen(false); zoomTo(n.id); loadNote(n); }}
                  style={{ padding: "8px 11px", fontSize: 12.5, color: T.text, cursor: "pointer", borderBottom: `1px solid ${T.borderSub}`, display: "flex", alignItems: "center", gap: 8 }}>
                  <i style={{ width: 7, height: 7, borderRadius: "50%", background: colorOf(n.folder, folders), flexShrink: 0 }} />
                  <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n.name}</span>
                  <span style={{ color: T.textMuted, fontSize: 11 }}>{n.folder}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div style={{ flex: 1 }} />
        <IconButton icon="close" title="Close" onClick={onClose}
          style={{ pointerEvents: "auto", width: 32, height: 32, background: T.panelSolid, border: `1px solid ${T.border}`, borderRadius: 10 }} />
      </div>

      {/* legend */}
      <div style={{ position: "absolute", left: 16, bottom: 14, display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5, color: T.textSub, pointerEvents: "none" }}>
        {folders.map(f => <div key={f} style={{ display: "flex", alignItems: "center", gap: 7 }}><i style={{ width: 8, height: 8, borderRadius: "50%", background: colorOf(f, folders) }} />{f || "(root)"}</div>)}
        {error && <div style={{ color: T.red, marginTop: 4 }}>{error}</div>}
        <div style={{ color: T.textMuted, marginTop: 4 }}>Drag to pan · scroll to zoom · click a note</div>
      </div>

      {/* note panel */}
      {selNode && (
        <div style={{ position: "absolute", top: 60, right: 16, bottom: 16, width: "min(380px, calc(100% - 32px))" }}>
          <Panel title={selNode.name} onClose={() => { setSelected(null); setNote(null); }} style={{ height: "100%" }}>
            <div style={{ fontSize: 11.5, color: T.textSub, marginBottom: 10, fontFamily: FONT_MONO }}>
              {selNode.path || selNode.folder} · {selNode.degree || 0} links{selNode.tags?.length ? ` · ${selNode.tags.map(t => "#" + t).join(" ")}` : ""}
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              {prefs.source === "vault" && (
                <a href={`obsidian://open?vault=${encodeURIComponent(data?.vault || "Obsidian")}&file=${encodeURIComponent(selNode.id)}`}
                  style={{ padding: "6px 12px", borderRadius: 8, fontSize: 12, fontWeight: 500, background: T.text, color: "#05070f", textDecoration: "none" }}>
                  Open in Obsidian
                </a>
              )}
              <Button onClick={() => zoomTo(selNode.id)} style={{ padding: "6px 12px", fontSize: 12 }}>Focus</Button>
            </div>
            <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: FONT_UI, fontSize: 13, lineHeight: 1.6, color: T.text, userSelect: "text" }}>
              {note ? note.content || "(empty note)" : prefs.source === "vault" ? "Loading…" : "Concept node of NEXT's architecture."}
            </pre>
          </Panel>
        </div>
      )}
    </div>
  );
}

function Seg({ value, opts, onChange }) {
  return (
    <div style={{ display: "flex", gap: 2, padding: 2, borderRadius: 8, background: "rgba(255,255,255,0.04)" }}>
      {opts.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)} aria-pressed={value === v} style={{
          fontSize: 12, fontWeight: value === v ? 500 : 400, padding: "4px 9px", borderRadius: 6, border: "none",
          cursor: "pointer", fontFamily: FONT_UI,
          background: value === v ? "rgba(255,255,255,0.12)" : "transparent",
          color: value === v ? T.text : T.textSub,
        }}>{l}</button>
      ))}
    </div>
  );
}
function Tog({ on, label, onChange }) {
  return (
    <button type="button" onClick={() => onChange(!on)} aria-pressed={on} style={{
      fontSize: 12, padding: "4px 9px", borderRadius: 7, border: "none", cursor: "pointer", fontFamily: FONT_UI,
      background: on ? "rgba(255,255,255,0.11)" : "transparent",
      color: on ? T.text : T.textMuted,
    }}>{label}</button>
  );
}
