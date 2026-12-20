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
import { T, FONT_UI, FONT_MONO, rgba } from "../theme";
import Card from "./shell/Card";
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
  const [prefs, setPrefsState] = useState(loadPrefs);
  const setPrefs = useCallback(patch => setPrefsState(p => { const n = { ...p, ...patch }; try { localStorage.setItem(PREFS_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; }), []);
  const [data, setData] = useState(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState(null);
  const [error, setError] = useState("");
  const colorOf = useCallback((folder, folders) => PALETTE[Math.max(0, folders.indexOf(folder)) % PALETTE.length], []);

  // ── data ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    let dead = false;
    setError("");
    if (prefs.source === "next") { setData(NEXT_GRAPH); return; }
    fetch(`${API}/vault/graph`).then(r => r.json()).then(g => { if (!dead) setData(g); }).catch(e => !dead && setError(String(e)));
    return () => { dead = true; };
  }, [prefs.source]);

  // ── graph instance (rebuilt when 2D/3D mode changes) ─────────────────────
  useEffect(() => {
    const el = mountRef.current;
    if (!el || !data) return;
    const folders = data.folders || [];
    const nodes = data.nodes.filter(n => prefs.folders || n.kind !== "folder").map(n => ({ ...n }));
    const ids = new Set(nodes.map(n => n.id));
    const visible = data.links.filter(l => (prefs.tags || l.kind !== "tag") && (prefs.folders || l.kind !== "folder") && ids.has(l.source) && ids.has(l.target));
    const links = visible.map(l => ({ ...l }));
    const q = query.trim().toLowerCase();
    const match = n => !q || n.name.toLowerCase().includes(q) || (n.tags || []).some(t => t.toLowerCase().includes(q));
    const size = n => n.kind === "folder" ? 1.6 : 2 + Math.min(10, Math.sqrt(n.degree || 0) * 1.6);

    const common = g => g
      .graphData({ nodes, links })
      .backgroundColor("rgba(0,0,0,0)")
      .nodeId("id").nodeLabel(n => n.kind === "folder" ? `📁 ${n.id.slice(7)}` : `${n.name}${n.folder ? ` · ${n.folder}` : ""}${n.degree ? ` · ${n.degree} links` : ""}`)
      .nodeColor(n => (q && !match(n)) ? "rgba(120,130,160,0.15)" : (selected === n.id ? "#ffffff" : n.kind === "folder" ? rgba(colorOf(n.folder, folders), 0.45) : colorOf(n.folder, folders)))
      .linkColor(l => l.kind === "tag" ? "rgba(168,107,255,0.25)" : l.kind === "folder" ? "rgba(160,180,230,0.09)" : "rgba(160,180,230,0.3)")
      .onNodeClick(n => { if (n.kind === "folder") { setSelected(null); setNote(null); return; } setSelected(n.id); if (prefs.source === "vault") { setNote(null); fetch(`${API}/vault/note?path=${encodeURIComponent(n.path)}`).then(r => r.json()).then(setNote).catch(() => {}); } })
      .onBackgroundClick(() => { setSelected(null); setNote(null); })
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
          if (!prefs.labels && selected !== n.id) return;
          if (n.kind === "folder" ? scale < 0.9 : (scale < 1.6 && (n.degree || 0) < 3 && selected !== n.id)) return;  // labels only when zoomed in / for hubs
          // canvas is already scaled by `scale`: divide so labels stay ~11 px on screen
          const label = n.name.length > 28 ? n.name.slice(0, 27) + "…" : n.name, fs = (selected === n.id ? 12.5 : 11) / scale;
          ctx.font = `${fs}px Inter, sans-serif`;
          ctx.textAlign = "center"; ctx.textBaseline = "top";
          ctx.fillStyle = (q && !match(n)) ? "rgba(200,210,240,0.15)" : (selected === n.id ? "#fff" : "rgba(220,228,255,0.75)");
          ctx.fillText(label, n.x, n.y + size(n) + 2);
        })
        .d3Force("charge").strength(-60);
      g.zoom(nodes.length > 120 ? 1.1 : 1.8, 0);
    }
    g.width(el.clientWidth).height(el.clientHeight);
    graphRef.current = g;
    const onResize = () => g.width(el.clientWidth).height(el.clientHeight);
    window.addEventListener("resize", onResize);
    return () => { window.removeEventListener("resize", onResize); try { g._destructor?.(); } catch { /* ignore */ } el.innerHTML = ""; graphRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, prefs.mode, prefs.tags, prefs.labels, prefs.folders]);

  // cheap updates that don't need a rebuild
  useEffect(() => { const g = graphRef.current; if (g) { g.nodeColor(g.nodeColor()); } }, [query, selected]);

  const zoomTo = id => {
    const g = graphRef.current; const n = g?.graphData().nodes.find(x => x.id === id); if (!n) return;
    if (prefs.mode === "3d") g.cameraPosition({ x: n.x * 1.4, y: n.y * 1.4, z: (n.z || 0) * 1.4 + 120 }, n, 800);
    else g.centerAt(n.x, n.y, 600) && g.zoom(3, 600);
  };
  const results = (data?.nodes || []).filter(n => query.trim() && n.name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8);
  const selNode = data?.nodes.find(n => n.id === selected);
  const folders = data?.folders || [];

  return (
    <div style={{ position: "fixed", top: 44, left: 58, right: 0, bottom: 92, zIndex: 70, background: "rgba(4,6,15,0.985)", fontFamily: FONT_UI, animation: "n-center-in .3s ease-out" }}>
      <div ref={mountRef} style={{ position: "absolute", inset: 0 }} />

      {/* toolbar */}
      <div style={{ position: "absolute", top: 12, left: 16, right: 16, display: "flex", alignItems: "center", gap: 8, pointerEvents: "none" }}>
        <div style={{ pointerEvents: "auto", display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", background: T.panel, backdropFilter: T.blur, border: `1px solid ${T.border}`, borderRadius: 8 }}>
          <Icon name="map3d" size={16} color={accent} />
          <span style={{ fontSize: 12.5, color: T.text }}>{prefs.source === "vault" ? `Vault graph · ${data?.nodes.length ?? "…"} notes` : "NEXT concept graph"}</span>
          <Seg value={prefs.source} opts={[["vault", "Obsidian"], ["next", "NEXT"]]} onChange={v => { setSelected(null); setNote(null); setPrefs({ source: v }); }} accent={accent} />
          <Seg value={prefs.mode} opts={[["2d", "2D"], ["3d", "3D"]]} onChange={v => setPrefs({ mode: v })} accent={accent} />
          <Tog on={prefs.labels} label="labels" onChange={v => setPrefs({ labels: v })} accent={accent} />
          <Tog on={prefs.tags} label="tag links" onChange={v => setPrefs({ tags: v })} accent={accent} />
          <Tog on={prefs.folders} label="folders" onChange={v => setPrefs({ folders: v })} accent={accent} />
        </div>
        <div style={{ pointerEvents: "auto", position: "relative" }}>
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search notes…" style={{ width: 220, padding: "8px 10px", borderRadius: 8, background: T.panel, backdropFilter: T.blur, border: `1px solid ${T.border}`, color: T.text, fontFamily: FONT_UI, fontSize: 12, outline: "none" }} />
          {results.length > 0 && (
            <div style={{ position: "absolute", top: 36, left: 0, width: 260, background: "rgba(8,11,24,0.95)", border: `1px solid ${T.border}`, borderRadius: 8, overflow: "hidden" }}>
              {results.map(n => <div key={n.id} onClick={() => { setSelected(n.id); zoomTo(n.id); if (prefs.source === "vault") fetch(`${API}/vault/note?path=${encodeURIComponent(n.path)}`).then(r => r.json()).then(setNote); }} style={{ padding: "7px 10px", fontSize: 12, color: T.text, cursor: "pointer", borderBottom: `1px solid ${T.borderSub}` }}><span style={{ color: colorOf(n.folder, folders) }}>●</span> {n.name} <span style={{ color: T.textMuted }}>{n.folder}</span></div>)}
            </div>
          )}
        </div>
        <div style={{ flex: 1 }} />
        <button onClick={onClose} style={{ pointerEvents: "auto", width: 30, height: 30, borderRadius: 8, border: `1px solid ${T.border}`, background: T.panel, color: T.textSub, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="close" size={14} /></button>
      </div>

      {/* legend */}
      <div style={{ position: "absolute", left: 16, bottom: 14, display: "flex", flexDirection: "column", gap: 4, fontSize: 10.5, color: T.textSub, pointerEvents: "none" }}>
        {folders.map(f => <div key={f} style={{ display: "flex", alignItems: "center", gap: 6 }}><i style={{ width: 8, height: 8, borderRadius: "50%", background: colorOf(f, folders) }} />{f || "(root)"}</div>)}
        {error && <div style={{ color: T.red }}>{error}</div>}
        <div style={{ color: T.textMuted, marginTop: 4 }}>drag · scroll · click a note</div>
      </div>

      {/* note panel */}
      {selNode && (
        <div style={{ position: "absolute", top: 60, right: 16, bottom: 16, width: 380 }}>
          <Card title={selNode.name} onClose={() => { setSelected(null); setNote(null); }} accent={accent} style={{ height: "100%" }}>
            <div style={{ fontSize: 10.5, color: T.textSub, marginBottom: 8, fontFamily: FONT_MONO }}>{selNode.path || selNode.folder} · {selNode.degree || 0} links{selNode.tags?.length ? ` · ${selNode.tags.map(t => "#" + t).join(" ")}` : ""}</div>
            {prefs.source === "vault" && (
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <a href={`obsidian://open?vault=${encodeURIComponent(data?.vault || "Obsidian")}&file=${encodeURIComponent(selNode.id)}`} style={{ fontSize: 11.5, color: accent, border: `1px solid ${rgba(accent, 0.45)}`, background: rgba(accent, 0.1), borderRadius: 6, padding: "5px 10px", textDecoration: "none" }}>Open in Obsidian</a>
                <button onClick={() => zoomTo(selNode.id)} style={{ fontSize: 11.5, color: T.textSub, border: `1px solid ${T.border}`, background: "transparent", borderRadius: 6, padding: "5px 10px", cursor: "pointer", fontFamily: FONT_UI }}>Focus</button>
              </div>
            )}
            <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: FONT_UI, fontSize: 12, lineHeight: 1.55, color: T.text }}>{note ? note.content || "(empty note)" : prefs.source === "vault" ? "Loading…" : "Concept node of NEXT's own architecture."}</pre>
          </Card>
        </div>
      )}
    </div>
  );
}

function Seg({ value, opts, onChange, accent }) {
  return <div style={{ display: "flex", gap: 2 }}>{opts.map(([v, l]) => <button key={v} onClick={() => onChange(v)} style={{ fontSize: 11, padding: "3px 9px", borderRadius: 5, cursor: "pointer", fontFamily: FONT_UI, border: `1px solid ${value === v ? rgba(accent, 0.5) : T.borderSub}`, background: value === v ? rgba(accent, 0.14) : "transparent", color: value === v ? accent : T.textSub }}>{l}</button>)}</div>;
}
function Tog({ on, label, onChange, accent }) {
  return <button onClick={() => onChange(!on)} style={{ fontSize: 11, padding: "3px 9px", borderRadius: 5, cursor: "pointer", fontFamily: FONT_UI, border: `1px solid ${on ? rgba(accent, 0.5) : T.borderSub}`, background: on ? rgba(accent, 0.14) : "transparent", color: on ? accent : T.textSub }}>{label}</button>;
}
