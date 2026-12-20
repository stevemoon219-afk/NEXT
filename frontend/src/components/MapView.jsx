/**
 * MapView — Full-viewport tactical map (2D / 3D)
 * Engine  : MapLibre GL JS
 * Imagery : ESRI World Imagery (free raster, no key)
 * Vectors : OpenFreeMap / OpenMapTiles planet tiles (free, no key)
 * Geocoder: Nominatim (free OSM geocoding)
 *
 * Performance notes (vs. the previous version):
 *  - Minimal custom style (~12 layers) instead of the 119-layer "bright" style.
 *  - No CSS filter / mix-blend-mode over the WebGL canvas — all toning is done
 *    with MapLibre raster paint properties on the GPU.
 *  - Overlays (grid, scan line, vignette) are individually switchable.
 *
 * Customization: gear button (top-right) → settings panel. Prefs persist in
 * localStorage under "next_map_prefs".
 */
import { useEffect, useRef, useState, useCallback } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

const ESRI_SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const OMT_URL  = "https://tiles.openfreemap.org/planet";
const GLYPHS   = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
const PREFS_KEY = "next_map_prefs";

const MAP_DEFAULTS = {
  base:          "satellite",  // satellite | dark
  accent:        "#00ff88",
  satBrightness: 0.62,         // 0.2 – 1
  pitch:         0,            // 0 – 70  (>0 = 3D)
  orbit:         false,        // slow auto-rotate
  buildings:     true,         // 3D extrusions (zoom ≥ 14)
  roads:         true,
  labels:        true,
  water:         true,
  roadGlow:      1,            // 0 – 2
  grid:          true,
  scan:          true,
  vignette:      true,
  zoom:          12,
};

function loadPrefs() {
  try { return { ...MAP_DEFAULTS, ...(JSON.parse(localStorage.getItem(PREFS_KEY)) || {}) }; }
  catch { return { ...MAP_DEFAULTS }; }
}
function savePrefs(p) { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } }

// ── Color helpers ──────────────────────────────────────────────────────────
function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map(c => c + c).join("") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };

// ── Nominatim geocoder ────────────────────────────────────────────────────
async function geocode(query) {
  const qs = new URLSearchParams({ q: query, format: "json", limit: "1" });
  const r  = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, {
    headers: { "Accept-Language": "en-US,en" },
  });
  const d = await r.json();
  if (!d.length) throw new Error("Location not found");
  return {
    lng:  parseFloat(d[0].lon),
    lat:  parseFloat(d[0].lat),
    name: d[0].display_name.split(",")[0].trim().toUpperCase(),
  };
}

// ── Style ──────────────────────────────────────────────────────────────────
const CLASS = {
  major:     ["motorway", "trunk"],
  primary:   ["primary"],
  secondary: ["secondary", "tertiary"],
  minor:     ["minor", "service", "track", "path", "living_street", "pedestrian"],
  rail:      ["rail", "transit"],
};
const inClass = list => ["match", ["get", "class"], list, true, false];
const width   = (z12, z16) => ["interpolate", ["linear"], ["zoom"], 5, 0.4, 12, z12, 16, z16];
const vis     = on => (on ? "visible" : "none");

function paintFor(p) {
  const a = p.accent;
  return {
    background:      { "background-color": p.base === "dark" ? "#03070d" : "#000" },
    sat:             { "raster-brightness-max": p.satBrightness, "raster-saturation": -0.28, "raster-contrast": 0.12 },
    water:           { "fill-color": "#041020", "fill-opacity": p.base === "dark" ? 1 : 0.6 },
    "road-glow":     { "line-color": a, "line-opacity": 0.22 * p.roadGlow, "line-blur": 6 },
    "road-minor":    { "line-color": rgba(a, 0.5),  "line-opacity": 0.5 },
    "road-secondary":{ "line-color": rgba(a, 0.7),  "line-opacity": 0.75 },
    "road-primary":  { "line-color": rgba(a, 0.85), "line-opacity": 0.85 },
    "road-major":    { "line-color": a,             "line-opacity": 0.92 },
    rail:            { "line-color": "#7b2d8b", "line-opacity": 0.45 },
    buildings:       { "fill-extrusion-color": rgba(a, 0.9), "fill-extrusion-opacity": 0.55,
                       "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
                       "fill-extrusion-base":   ["coalesce", ["get", "render_min_height"], 0] },
    "place-labels":  { "text-color": a, "text-halo-color": "rgba(0,10,5,0.95)", "text-halo-width": 1.6 },
    "road-labels":   { "text-color": rgba(a, 0.8), "text-halo-color": "rgba(0,10,5,0.9)", "text-halo-width": 1.2 },
  };
}

function visibilityFor(p) {
  return {
    sat:              p.base !== "dark",
    water:            p.water,
    "road-glow":      p.roads && p.roadGlow > 0,
    "road-minor":     p.roads, "road-secondary": p.roads, "road-primary": p.roads, "road-major": p.roads,
    rail:             p.roads,
    buildings:        p.buildings,
    "place-labels":   p.labels,
    "road-labels":    p.labels,
  };
}

function buildStyle(p) {
  const P = paintFor(p), V = visibilityFor(p);
  const L = (id, def) => ({ id, ...def, layout: { ...(def.layout || {}), ...(id in V ? { visibility: vis(V[id]) } : {}) }, paint: { ...(def.paint || {}), ...(P[id] || {}) } });
  return {
    version: 8,
    glyphs: GLYPHS,
    sources: {
      sat: { type: "raster", tiles: [ESRI_SAT], tileSize: 256, maxzoom: 19, attribution: "ESRI" },
      omt: { type: "vector", url: OMT_URL, attribution: "OpenFreeMap © OpenMapTiles © OpenStreetMap" },
    },
    layers: [
      L("background", { type: "background" }),
      L("sat",   { type: "raster", source: "sat" }),
      L("water", { type: "fill", source: "omt", "source-layer": "water" }),
      L("road-glow", { type: "line", source: "omt", "source-layer": "transportation", minzoom: 6,
        filter: inClass([...CLASS.major, ...CLASS.primary]), layout: { "line-cap": "round" },
        paint: { "line-width": width(6, 14) } }),
      L("road-minor", { type: "line", source: "omt", "source-layer": "transportation", minzoom: 12,
        filter: inClass(CLASS.minor), paint: { "line-width": width(0.6, 1.6) } }),
      L("road-secondary", { type: "line", source: "omt", "source-layer": "transportation", minzoom: 9,
        filter: inClass(CLASS.secondary), paint: { "line-width": width(1, 2.4) } }),
      L("road-primary", { type: "line", source: "omt", "source-layer": "transportation", minzoom: 7,
        filter: inClass(CLASS.primary), layout: { "line-cap": "round" }, paint: { "line-width": width(1.4, 3.2) } }),
      L("road-major", { type: "line", source: "omt", "source-layer": "transportation", minzoom: 4,
        filter: inClass(CLASS.major), layout: { "line-cap": "round" }, paint: { "line-width": width(1.8, 4) } }),
      L("rail", { type: "line", source: "omt", "source-layer": "transportation", minzoom: 11,
        filter: inClass(CLASS.rail), paint: { "line-width": 1, "line-dasharray": [3, 3] } }),
      L("buildings", { type: "fill-extrusion", source: "omt", "source-layer": "building", minzoom: 14 }),
      L("road-labels", { type: "symbol", source: "omt", "source-layer": "transportation_name", minzoom: 13,
        layout: { "symbol-placement": "line", "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]],
                  "text-font": ["Noto Sans Regular"], "text-size": 10, "text-letter-spacing": 0.08 } }),
      L("place-labels", { type: "symbol", source: "omt", "source-layer": "place", minzoom: 2,
        filter: ["match", ["get", "class"], ["country", "state", "city", "town", "village"], true, false],
        layout: { "text-field": ["coalesce", ["get", "name_en"], ["get", "name"]],
                  "text-font": ["Noto Sans Regular"], "text-transform": "uppercase", "text-letter-spacing": 0.12,
                  "text-size": ["match", ["get", "class"], "country", 13, "state", 11, "city", 12, "town", 10, 9] } }),
    ],
  };
}

function applyPrefs(map, p) {
  const P = paintFor(p), V = visibilityFor(p);
  for (const [id, props] of Object.entries(P))
    for (const [k, v] of Object.entries(props)) { try { map.setPaintProperty(id, k, v); } catch { /* layer not in style */ } }
  for (const [id, on] of Object.entries(V)) { try { map.setLayoutProperty(id, "visibility", vis(on)); } catch { /* layer not in style */ } }
  if (Math.abs(map.getPitch() - p.pitch) > 0.5) map.easeTo({ pitch: p.pitch, duration: 700 });
}

// ── Tactical reticle marker ────────────────────────────────────────────────
function makeReticle() {
  const el = document.createElement("div");
  el.style.cssText = "position:relative;width:0;height:0;pointer-events:none;";
  el.innerHTML = `<div class="r-outer"></div><div class="r-spin"></div><div class="r-mid"></div>
    <div class="r-ch-h"></div><div class="r-ch-v"></div><div class="r-dot"></div>`;
  return el;
}

// ── Small UI atoms ─────────────────────────────────────────────────────────
function Row({ label, children }) {
  return (
    <label className="mp-row">
      <span>{label}</span>
      {children}
    </label>
  );
}
function Toggle({ on, onChange }) {
  return <button type="button" className={"mp-toggle" + (on ? " on" : "")} onClick={() => onChange(!on)}><i /></button>;
}

export default function MapView({ query = "New York", onPrefsChange }) {
  const containerRef = useRef(null);
  const mapRef       = useRef(null);
  const markerRef    = useRef(null);
  const orbitRef     = useRef(null);
  const [loaded,    setLoaded]    = useState(false);
  const [locating,  setLocating]  = useState(false);
  const [coords,    setCoords]    = useState(null);
  const [label,     setLabel]     = useState("—");
  const [prefs,     setPrefs]     = useState(loadPrefs);
  const [open,      setOpen]      = useState(false);
  const [search,    setSearch]    = useState("");
  const [target,    setTarget]    = useState(query);

  const set = useCallback((patch) => setPrefs(p => { const n = { ...p, ...patch }; savePrefs(n); onPrefsChange?.(n); return n; }), [onPrefsChange]);

  const [lastQuery, setLastQuery] = useState(query);
  if (query !== lastQuery) { setLastQuery(query); setTarget(query); }

  // ── Init map once ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const p = loadPrefs();
    const map = new maplibregl.Map({
      container:          containerRef.current,
      style:              buildStyle(p),
      center:             [0, 20],
      zoom:               2,
      pitch:              p.pitch,
      minZoom:            1,
      maxZoom:            19,
      maxPitch:           70,
      attributionControl: false,
      antialias:          false,
      fadeDuration:       0,
      pitchWithRotate:    true,
      dragRotate:         true,
      touchPitch:         true,
      maxTileCacheSize:   200,
    });
    map.on("load", () => setLoaded(true));
    map.on("error", e => { if (e?.error?.message && !/tile/i.test(e.error.message)) console.warn("[map]", e.error.message); });
    mapRef.current = map;
    return () => { clearInterval(orbitRef.current); map.remove(); mapRef.current = null; };
  }, []);

  // ── Apply prefs live ──────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    applyPrefs(map, prefs);
  }, [prefs, loaded]);

  // ── Orbit (slow auto-rotate) ──────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    clearInterval(orbitRef.current);
    if (!map || !loaded || !prefs.orbit) return;
    let userBusy = false;
    const busy = () => { userBusy = true; };
    const free = () => { userBusy = false; };
    map.on("mousedown", busy); map.on("touchstart", busy); map.on("wheel", busy);
    map.on("mouseup", free);   map.on("touchend", free);
    orbitRef.current = setInterval(() => {
      if (userBusy || locating) return;
      map.setBearing(map.getBearing() + 0.08);
    }, 33);
    return () => {
      clearInterval(orbitRef.current);
      map.off("mousedown", busy); map.off("touchstart", busy); map.off("wheel", busy);
      map.off("mouseup", free);   map.off("touchend", free);
    };
  }, [prefs.orbit, loaded, locating]);

  // ── Geocode + fly whenever target changes ─────────────────────────────────
  useEffect(() => {
    if (!target || !loaded || !mapRef.current) return;
    let dead = false;
    const map = mapRef.current;
    setLocating(true);
    setLabel(target.toUpperCase().slice(0, 32));

    geocode(target)
      .then(({ lng, lat, name }) => {
        if (dead) return;
        setCoords({ lng, lat });
        setLabel(name.slice(0, 32));
        markerRef.current?.remove();
        markerRef.current = new maplibregl.Marker({ element: makeReticle(), anchor: "center" })
          .setLngLat([lng, lat]).addTo(map);
        map.flyTo({
          center: [lng, lat], zoom: prefs.zoom, pitch: prefs.pitch,
          duration: 1900, easing: t => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
        });
        setLocating(false);
      })
      .catch(() => { if (!dead) { setLabel("NOT FOUND"); setLocating(false); } });
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, loaded]);

  const [ar, ag, ab] = hexToRgb(prefs.accent);
  const is3D = prefs.pitch > 0;

  return (
    <div style={{ width: "100%", height: "100%", position: "relative", background: "#040410",
                  "--acc": prefs.accent, "--acc-rgb": `${ar},${ag},${ab}` }}>
      <style>{`
        .maplibregl-ctrl-logo, .maplibregl-ctrl-attrib, .maplibregl-ctrl-top-left, .maplibregl-ctrl-top-right,
        .maplibregl-ctrl-bottom-left, .maplibregl-ctrl-bottom-right { display: none !important; }

        .r-outer, .r-spin, .r-mid, .r-ch-h, .r-ch-v, .r-dot { position:absolute; top:0; left:0; transform:translate(-50%,-50%); }
        .r-outer { width:58px; height:58px; border-radius:50%; border:1px solid rgba(var(--acc-rgb),0.40);
                   box-shadow:0 0 18px rgba(var(--acc-rgb),0.12), inset 0 0 12px rgba(var(--acc-rgb),0.06); animation:rPulse 2.6s ease-in-out infinite; }
        .r-spin  { width:40px; height:40px; border-radius:50%; border:1px dashed rgba(var(--acc-rgb),0.22); animation:rSpin 9s linear infinite; }
        .r-mid   { width:22px; height:22px; border-radius:50%; border:1.5px solid rgba(var(--acc-rgb),0.70); }
        .r-ch-h  { width:72px; height:1px; background:linear-gradient(90deg,transparent,rgba(var(--acc-rgb),0.30),rgba(var(--acc-rgb),0.50),rgba(var(--acc-rgb),0.30),transparent); }
        .r-ch-v  { width:1px; height:72px; background:linear-gradient(180deg,transparent,rgba(var(--acc-rgb),0.30),rgba(var(--acc-rgb),0.50),rgba(var(--acc-rgb),0.30),transparent); }
        .r-dot   { width:6px; height:6px; border-radius:50%; background:var(--acc); box-shadow:0 0 8px var(--acc), 0 0 20px rgba(var(--acc-rgb),0.45); }
        @keyframes rPulse { 0%,100%{transform:translate(-50%,-50%) scale(1);opacity:.75} 50%{transform:translate(-50%,-50%) scale(1.5);opacity:.2} }
        @keyframes rSpin  { from{transform:translate(-50%,-50%) rotate(0)} to{transform:translate(-50%,-50%) rotate(360deg)} }
        @keyframes satScan { 0%{top:-1px} 100%{top:100%} }

        .mp-btn { font-family:'Share Tech Mono',monospace; font-size:8px; letter-spacing:.22em; color:rgba(var(--acc-rgb),.75);
                  background:rgba(4,4,16,.55); border:1px solid rgba(var(--acc-rgb),.28); padding:5px 9px; cursor:pointer; pointer-events:auto; }
        .mp-btn:hover, .mp-btn.on { background:rgba(var(--acc-rgb),.12); color:var(--acc); }
        .mp-panel { position:absolute; top:78px; right:18px; z-index:7; width:236px; pointer-events:auto;
                    background:rgba(4,6,14,.86); border:1px solid rgba(var(--acc-rgb),.25); backdrop-filter:blur(8px);
                    padding:12px 12px 10px; font-family:'Share Tech Mono',monospace; color:rgba(var(--acc-rgb),.8); font-size:9px; letter-spacing:.12em; }
        .mp-h { font-size:7px; letter-spacing:.26em; opacity:.5; margin:10px 0 5px; }
        .mp-row { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:5px 0; }
        .mp-row > span { opacity:.85; }
        .mp-row input[type=range] { width:110px; accent-color:var(--acc); }
        .mp-row input[type=color] { width:28px; height:18px; border:1px solid rgba(var(--acc-rgb),.3); background:transparent; padding:0; cursor:pointer; }
        .mp-row select { background:rgba(0,0,0,.5); color:var(--acc); border:1px solid rgba(var(--acc-rgb),.3); font:inherit; font-size:8px; letter-spacing:.1em; padding:2px 4px; }
        .mp-toggle { width:28px; height:14px; border-radius:7px; border:1px solid rgba(var(--acc-rgb),.35); background:rgba(0,0,0,.4); position:relative; cursor:pointer; padding:0; }
        .mp-toggle i { position:absolute; top:2px; left:2px; width:8px; height:8px; border-radius:50%; background:rgba(var(--acc-rgb),.35); transition:left .15s; }
        .mp-toggle.on { border-color:var(--acc); } .mp-toggle.on i { left:16px; background:var(--acc); box-shadow:0 0 6px var(--acc); }
        .mp-search { width:100%; box-sizing:border-box; background:rgba(0,0,0,.5); border:1px solid rgba(var(--acc-rgb),.3); color:var(--acc);
                     font:inherit; font-size:9px; letter-spacing:.1em; padding:5px 7px; outline:none; }
        .mp-search::placeholder { color:rgba(var(--acc-rgb),.35); }
        .mp-reset { margin-top:8px; width:100%; }
      `}</style>

      {/* Map canvas — no CSS filter here: keep the WebGL surface cheap to composite */}
      <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />

      {prefs.vignette && (
        <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 2,
          background: "radial-gradient(ellipse 85% 80% at 50% 50%, transparent 55%, rgba(4,4,16,0.70) 100%)" }} />
      )}
      {prefs.grid && (
        <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 2,
          backgroundImage: `radial-gradient(rgba(${ar},${ag},${ab},0.06) 1px, transparent 1px)`, backgroundSize: "44px 44px" }} />
      )}
      {prefs.scan && (
        <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none", zIndex: 3 }}>
          <div style={{ position: "absolute", left: 0, right: 0, height: 1,
            background: `linear-gradient(90deg,transparent,rgba(${ar},${ag},${ab},0.10),rgba(${ar},${ag},${ab},0.22),rgba(${ar},${ag},${ab},0.10),transparent)`,
            animation: "satScan 8s linear infinite" }} />
        </div>
      )}

      {/* Corner brackets */}
      {[{ top: 0, left: 0 }, { top: 0, right: 0 }, { bottom: 0, left: 0 }, { bottom: 0, right: 0 }].map((s, i) => (
        <div key={i} style={{ position: "absolute", ...s, width: 30, height: 30, pointerEvents: "none", zIndex: 4,
          borderTop:    "top" in s    ? `1px solid rgba(${ar},${ag},${ab},0.28)` : undefined,
          borderBottom: "bottom" in s ? `1px solid rgba(${ar},${ag},${ab},0.28)` : undefined,
          borderLeft:   "left" in s   ? `1px solid rgba(${ar},${ag},${ab},0.28)` : undefined,
          borderRight:  "right" in s  ? `1px solid rgba(${ar},${ag},${ab},0.28)` : undefined }} />
      ))}

      {/* Location label — top-left */}
      <div style={{ position: "absolute", top: 50, left: 18, display: "flex", alignItems: "center", gap: 8, pointerEvents: "none", zIndex: 5 }}>
        <div style={{ width: 5, height: 5, borderRadius: "50%", flexShrink: 0,
          background: locating ? "#ffaa00" : prefs.accent, boxShadow: `0 0 8px ${locating ? "#ffaa00" : prefs.accent}`,
          animation: locating ? "n-pulse 0.55s ease-in-out infinite" : "n-pulse 3s ease-in-out infinite" }} />
        <span style={{ fontFamily: "'Share Tech Mono', monospace", fontSize: 8, letterSpacing: "0.22em",
          color: locating ? "rgba(255,170,0,0.75)" : `rgba(${ar},${ag},${ab},0.65)` }}>
          {locating ? `ACQUIRING · ${label}` : `◈ ${is3D ? "3D" : "SAT"} · ${label}`}
        </span>
      </div>

      {/* Controls — top-right */}
      <div style={{ position: "absolute", top: 46, right: 18, display: "flex", gap: 6, zIndex: 6 }}>
        <button className={"mp-btn" + (is3D ? " on" : "")} onClick={() => set({ pitch: is3D ? 0 : 55 })}>{is3D ? "3D" : "2D"}</button>
        <button className={"mp-btn" + (prefs.orbit ? " on" : "")} onClick={() => set({ orbit: !prefs.orbit })}>ORBIT</button>
        <button className={"mp-btn" + (open ? " on" : "")} onClick={() => setOpen(o => !o)}>⚙ MAP</button>
      </div>

      {open && (
        <div className="mp-panel">
          <form onSubmit={e => { e.preventDefault(); if (search.trim()) { setTarget(search.trim()); setSearch(""); } }}>
            <input className="mp-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="GO TO… (ENTER)" />
          </form>

          <div className="mp-h">VIEW</div>
          <Row label="BASE">
            <select value={prefs.base} onChange={e => set({ base: e.target.value })}>
              <option value="satellite">SATELLITE</option>
              <option value="dark">DARK VECTOR</option>
            </select>
          </Row>
          <Row label="ACCENT"><input type="color" value={prefs.accent} onChange={e => set({ accent: e.target.value })} /></Row>
          <Row label="SAT LIGHT"><input type="range" min="0.2" max="1" step="0.02" value={prefs.satBrightness} onChange={e => set({ satBrightness: +e.target.value })} /></Row>
          <Row label="ZOOM"><input type="range" min="3" max="18" step="1" value={prefs.zoom} onChange={e => { set({ zoom: +e.target.value }); mapRef.current?.easeTo({ zoom: +e.target.value, duration: 400 }); }} /></Row>

          <div className="mp-h">3D</div>
          <Row label="TILT"><input type="range" min="0" max="70" step="1" value={prefs.pitch} onChange={e => set({ pitch: +e.target.value })} /></Row>
          <Row label="BUILDINGS"><Toggle on={prefs.buildings} onChange={v => set({ buildings: v })} /></Row>
          <Row label="ORBIT"><Toggle on={prefs.orbit} onChange={v => set({ orbit: v })} /></Row>

          <div className="mp-h">LAYERS</div>
          <Row label="ROADS"><Toggle on={prefs.roads} onChange={v => set({ roads: v })} /></Row>
          <Row label="ROAD GLOW"><input type="range" min="0" max="2" step="0.1" value={prefs.roadGlow} onChange={e => set({ roadGlow: +e.target.value })} /></Row>
          <Row label="LABELS"><Toggle on={prefs.labels} onChange={v => set({ labels: v })} /></Row>
          <Row label="WATER"><Toggle on={prefs.water} onChange={v => set({ water: v })} /></Row>

          <div className="mp-h">OVERLAYS</div>
          <Row label="GRID"><Toggle on={prefs.grid} onChange={v => set({ grid: v })} /></Row>
          <Row label="SCAN LINE"><Toggle on={prefs.scan} onChange={v => set({ scan: v })} /></Row>
          <Row label="VIGNETTE"><Toggle on={prefs.vignette} onChange={v => set({ vignette: v })} /></Row>

          <button className="mp-btn mp-reset" onClick={() => set({ ...MAP_DEFAULTS })}>RESET DEFAULTS</button>
        </div>
      )}

      {/* Coordinate readout — bottom-left */}
      {coords && !locating && (
        <div style={{ position: "absolute", bottom: 70, left: 18, fontFamily: "'Share Tech Mono', monospace", pointerEvents: "none", zIndex: 5, lineHeight: 1.7 }}>
          <div style={{ fontSize: 6, letterSpacing: "0.2em", color: `rgba(${ar},${ag},${ab},0.30)`, marginBottom: 1 }}>COORDINATES</div>
          <div style={{ fontSize: 9, letterSpacing: "0.11em", color: `rgba(${ar},${ag},${ab},0.58)` }}>{Math.abs(coords.lat).toFixed(5)}° {coords.lat >= 0 ? "N" : "S"}</div>
          <div style={{ fontSize: 9, letterSpacing: "0.11em", color: `rgba(${ar},${ag},${ab},0.58)` }}>{Math.abs(coords.lng).toFixed(5)}° {coords.lng >= 0 ? "E" : "W"}</div>
          <div style={{ fontSize: 6, letterSpacing: "0.18em", color: `rgba(${ar},${ag},${ab},0.30)`, marginTop: 3 }}>DRAG · SCROLL · ⌃DRAG TILT · ⇧DRAG ROTATE</div>
        </div>
      )}

      {/* Acquiring overlay */}
      {locating && (
        <div style={{ position: "absolute", inset: 0, zIndex: 8, background: "rgba(4,4,16,0.35)", display: "flex", alignItems: "center",
          justifyContent: "center", flexDirection: "column", gap: 12, pointerEvents: "none", animation: "n-fadein 0.3s ease-out" }}>
          <div style={{ fontSize: 8, letterSpacing: "0.26em", color: `rgba(${ar},${ag},${ab},0.5)`, fontFamily: "monospace" }}>ACQUIRING TARGET</div>
          <div style={{ display: "flex", gap: 6 }}>
            {[0, 1, 2].map(i => <div key={i} style={{ width: 5, height: 5, borderRadius: "50%", background: prefs.accent, animation: `n-pulse 0.8s ${i * 0.15}s infinite` }} />)}
          </div>
        </div>
      )}

      {/* Init overlay */}
      {!loaded && (
        <div style={{ position: "absolute", inset: 0, zIndex: 9, background: "#040410", display: "flex", alignItems: "center",
          justifyContent: "center", flexDirection: "column", gap: 12, pointerEvents: "none" }}>
          <div style={{ fontSize: 8, letterSpacing: "0.26em", color: `rgba(${ar},${ag},${ab},0.4)`, fontFamily: "monospace" }}>LOADING MAP ENGINE</div>
          <div style={{ display: "flex", gap: 6 }}>
            {[0, 1, 2].map(i => <div key={i} style={{ width: 5, height: 5, borderRadius: "50%", background: prefs.accent, animation: `n-pulse 0.8s ${i * 0.18}s infinite` }} />)}
          </div>
        </div>
      )}
    </div>
  );
}
