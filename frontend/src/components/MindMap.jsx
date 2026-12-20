/**
 * MindMap — 3D holographic spatial graph (the "MAP3D" page)
 * Three.js · custom ShaderMaterial · UnrealBloomPass · optional BokehPass · CSS2DRenderer
 *
 * v2 — performance + customization
 *  • Quality presets (low / balanced / high) drive pixel ratio, sphere detail,
 *    star count and which post passes run. Depth-of-field is OFF by default:
 *    it renders the whole scene a second time for depth and was the main lag.
 *  • Every post pass is a toggle. Frame cap (30/60). Renders pause when the
 *    tab is hidden.
 *  • Editable graph: click a node to select; add / rename / recolor / delete
 *    from the ⚙ panel. Graph + prefs persist in localStorage.
 *  • Auto-rotate, label size, ring / star / pulse controls.
 */
import { useEffect, useRef, useState, useCallback } from "react";
import * as THREE from "three";
import { OrbitControls }    from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { EffectComposer }   from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass }       from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass }  from "three/addons/postprocessing/UnrealBloomPass.js";
import { BokehPass }        from "three/addons/postprocessing/BokehPass.js";
import { ShaderPass }       from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass }       from "three/addons/postprocessing/OutputPass.js";
import {
  forceSimulation, forceLink,
  forceManyBody, forceCenter, forceCollide,
} from "d3-force-3d";

// ── Palette ───────────────────────────────────────────────────────────────────
const PAL_HEX = {
  core:"#00d4ff", data:"#00ff88", agent:"#b060ff",
  time:"#ffc040", teach:"#4488ff", user:"#ff6030",
};
const GROUPS = Object.keys(PAL_HEX);
function groupHex(group, custom) { return (custom && custom[group]) || PAL_HEX[group] || PAL_HEX.core; }
function nodeColor(group, custom) { return new THREE.Color(groupHex(group, custom)); }

// ── Default graph ─────────────────────────────────────────────────────────────
const DEFAULT_NODES = [
  { id:"NEXT",     label:"NEXT",      group:"core",  val:22, hub:true  },
  { id:"Memory",   label:"Memory",    group:"data",  val:14 },
  { id:"Tools",    label:"Tools",     group:"data",  val:14 },
  { id:"Research", label:"Research",  group:"agent", val:14 },
  { id:"Schedule", label:"Schedule",  group:"time",  val:14 },
  { id:"Learning", label:"Learning",  group:"teach", val:14 },
  { id:"Vision",   label:"Vision",    group:"agent", val:10 },
  { id:"Voice",    label:"Voice",     group:"data",  val:10 },
  { id:"Board",    label:"Whiteboard",group:"teach", val:10 },
  { id:"News",     label:"News",      group:"time",  val:10 },
];
const DEFAULT_LINKS = [
  ["NEXT","Memory"], ["NEXT","Tools"],    ["NEXT","Research"],
  ["NEXT","Schedule"],["NEXT","Learning"],["NEXT","Vision"],
  ["NEXT","Voice"],  ["Learning","Board"], ["Tools","News"],
  ["Research","Memory"], ["Schedule","Learning"],
];

const LAYOUTS = {
  centralized:   { charge:-90,  center:0.9,  dist:60,  cam:new THREE.Vector3(0,0,230)   },
  decentralized: { charge:-260, center:0.03, dist:120, cam:new THREE.Vector3(80,40,370)  },
  distributed:   { charge:-620, center:0.004,dist:180, cam:new THREE.Vector3(0,60,590)   },
};

// ── Persistence ───────────────────────────────────────────────────────────────
const PREFS_KEY = "next_mindmap_prefs";
const GRAPH_KEY = "next_mindmap_graph";

const MM_DEFAULTS = {
  quality:     "balanced",   // low | balanced | high
  fpsCap:      60,           // 30 | 60
  bloom:       true,
  bloomStr:    1.65,
  dof:         false,        // depth of field — expensive
  aberration:  true,
  stars:       true,
  rings:       true,
  pulses:      true,
  pulseSpeed:  0.36,
  autoRotate:  false,
  rotateSpeed: 0.6,
  labels:      true,
  labelSize:   10,
  topology:    "decentralized",
  colors:      {},           // per-group overrides { core: "#hex", ... }
};
const QUALITY = {
  low:      { dpr: 1,   segs: 20, stars: 0.35 },
  balanced: { dpr: 1.5, segs: 32, stars: 0.7  },
  high:     { dpr: 2,   segs: 48, stars: 1    },
};

function loadPrefs() {
  try { return { ...MM_DEFAULTS, ...(JSON.parse(localStorage.getItem(PREFS_KEY)) || {}) }; }
  catch { return { ...MM_DEFAULTS }; }
}
function savePrefs(p) { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } }
function loadGraph() {
  try {
    const g = JSON.parse(localStorage.getItem(GRAPH_KEY));
    if (g?.nodes?.length) return g;
  } catch { /* fall through to defaults */ }
  return { nodes: DEFAULT_NODES.map(n => ({ ...n })), links: DEFAULT_LINKS.map(l => [...l]) };
}
function saveGraph(nodes, links) {
  const idOf = x => (typeof x === "object" ? x.id : x);
  const g = {
    nodes: nodes.map(({ id, label, group, val, hub }) => ({ id, label, group, val, hub: !!hub })),
    links: links.map(l => [idOf(l.source), idOf(l.target)]),
  };
  try { localStorage.setItem(GRAPH_KEY, JSON.stringify(g)); } catch { /* storage unavailable */ }
}

// ─────────────────────────────────────────────────────────────────────────────
// SHADERS
// ─────────────────────────────────────────────────────────────────────────────
const NODE_VERT = `
varying vec3 vNormal; varying vec3 vViewDir; varying vec2 vUv;
void main(){
  vUv = uv;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormal  = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}`;
const NODE_FRAG = `
uniform vec3 uColor; uniform float uTime; uniform float uSel;
varying vec3 vNormal; varying vec3 vViewDir; varying vec2 vUv;
void main(){
  vec3 n = normalize(vNormal); vec3 v = normalize(vViewDir);
  float NdotV = max(0.0, dot(n, v));
  float rim  = pow(1.0 - NdotV, 3.0);
  float scan = sin(vUv.y * 92.0 + uTime * 1.5) * 0.042 + sin(vUv.y * 22.0 + uTime * 0.24) * 0.016;
  vec3  L    = normalize(vec3(0.8, 1.4, 1.0));
  float diff = max(0.0, dot(n, L)) * 0.13;
  vec3  H    = normalize(L + v);
  float spec = pow(max(0.0, dot(n, H)), 30.0) * 0.20;
  vec3 col = uColor * (0.04 + scan + diff + uSel * 0.25) + uColor * rim * (4.6 + uSel * 2.0) + vec3(1.0) * spec;
  float alpha = 0.16 + rim * 0.84 + uSel * 0.15;
  gl_FragColor = vec4(col, alpha);
}`;
const EDGE_VERT = `
attribute float aProgress; varying float vProgress; varying vec3 vColor;
void main(){ vProgress = aProgress; vColor = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const EDGE_FRAG = `
uniform float uTime; uniform float uSpeed; uniform float uPulse;
varying float vProgress; varying vec3 vColor;
void main(){
  float pulse = 0.0;
  for(int i = 0; i < 3; i++){
    float t = fract(uTime * uSpeed + float(i) * 0.333);
    float d = abs(vProgress - t);
    pulse += exp(-d * d * 180.0) * 2.4;
  }
  pulse *= uPulse;
  float totalA = clamp(0.28 + pulse * 0.52, 0.0, 1.0);
  vec3  col    = vColor * (1.0 + pulse * 3.6);
  gl_FragColor = vec4(col, totalA);
}`;
const ABERR_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const ABERR_FRAG = `
uniform sampler2D tDiffuse; uniform float uOffset; varying vec2 vUv;
void main(){
  vec2 delta = (vUv - 0.5) * uOffset;
  float r = texture2D(tDiffuse, vUv + delta).r;
  float g = texture2D(tDiffuse, vUv).g;
  float b = texture2D(tDiffuse, vUv - delta).b;
  float vig = 1.0 - dot(vUv - 0.5, vUv - 0.5) * 1.65;
  gl_FragColor = vec4(vec3(r, g, b) * clamp(vig, 0.0, 1.0), 1.0);
}`;

// ─────────────────────────────────────────────────────────────────────────────
// MESH BUILDERS
// ─────────────────────────────────────────────────────────────────────────────
function buildNodeMesh(node, opts) {
  const { segs, colors, labelSize } = opts;
  const col = nodeColor(node.group, colors);
  const hex = groupHex(node.group, colors);
  const r   = Math.sqrt(node.val || 10) * 2.6;
  const grp = new THREE.Group();
  grp.userData.nodeId = node.id;

  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(r, segs, segs),
    new THREE.ShaderMaterial({
      uniforms: { uColor:{ value: col.clone() }, uTime:{ value: 0 }, uSel:{ value: 0 } },
      vertexShader: NODE_VERT, fragmentShader: NODE_FRAG, transparent: true, depthWrite: false,
    }),
  );
  sphere.userData.isNode = true;
  grp.add(sphere);

  const ringCfgs = node.hub
    ? [{ rx: Math.PI/2, ry: 0, rz: 0, sr: 1.02, speed: 0.006 },
       { rx: Math.PI/4, ry: Math.PI/4, rz: 0, sr: 1.20, speed: -0.0045 },
       { rx: 0, ry: Math.PI/2, rz: Math.PI/6, sr: 1.38, speed: 0.0032 }]
    : [{ rx: Math.PI/3, ry: 0, rz: 0, sr: 1.12, speed: node.val > 12 ? 0.0055 : 0.0085 }];
  ringCfgs.forEach(cfg => {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(r * cfg.sr, 0.38, 4, Math.max(36, segs * 1.5)),
      new THREE.MeshBasicMaterial({ color: col, wireframe: true, transparent: true, opacity: 0.40, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    ring.rotation.set(cfg.rx, cfg.ry, cfg.rz);
    ring.userData.ringSpeed = cfg.speed;
    ring.userData.isRing = true;
    grp.add(ring);
  });

  const gap = r + 5, len = 5;
  const ticks = new Float32Array([gap,0,0, gap+len,0,0, -gap,0,0, -(gap+len),0,0, 0,gap,0, 0,gap+len,0, 0,-gap,0, 0,-(gap+len),0]);
  const tickGeo = new THREE.BufferGeometry();
  tickGeo.setAttribute("position", new THREE.BufferAttribute(ticks, 3));
  grp.add(new THREE.LineSegments(tickGeo, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.40, depthWrite: false, blending: THREE.AdditiveBlending })));

  if (node.hub) {
    const bs = r + 14, bt = 5;
    const bracket = new Float32Array([
      -bs+bt, bs,0, -bs, bs,0,  -bs, bs,0, -bs, bs-bt,0,
       bs-bt, bs,0,  bs, bs,0,   bs, bs,0,  bs, bs-bt,0,
      -bs+bt,-bs,0, -bs,-bs,0,  -bs,-bs,0, -bs,-(bs-bt),0,
       bs-bt,-bs,0,  bs,-bs,0,   bs,-bs,0,  bs,-(bs-bt),0,
    ]);
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute("position", new THREE.BufferAttribute(bracket, 3));
    grp.add(new THREE.LineSegments(bGeo, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.26, depthWrite: false, blending: THREE.AdditiveBlending })));
  }

  const div = document.createElement("div");
  div.textContent = node.label;
  div.style.cssText = `
    font-family:'JetBrains Mono','Fira Code','Share Tech Mono',monospace; font-size:${labelSize}px; letter-spacing:0.13em;
    color:${hex}; opacity:${node.hub ? 0.92 : 0.55}; text-shadow:0 0 6px ${hex}66;
    pointer-events:none; white-space:nowrap; user-select:none; padding-top:${r + 10}px; transition:opacity .3s;`;
  div.dataset.nodeId = node.id;
  grp.add(new CSS2DObject(div));
  return grp;
}

function disposeGroup(grp) {
  grp.traverse(c => { c.geometry?.dispose?.(); if (c.material) (Array.isArray(c.material) ? c.material : [c.material]).forEach(m => m.dispose?.()); });
  grp.children.filter(c => c.isCSS2DObject).forEach(c => c.element?.remove());
}

function buildEdgeMesh(srcId, tgtId, nodes, colors, prefs) {
  const sn = nodes.find(n => n.id === srcId) || {};
  const tn = nodes.find(n => n.id === tgtId) || {};
  const cA = nodeColor(sn.group, colors), cB = nodeColor(tn.group, colors);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position",  new THREE.BufferAttribute(new Float32Array(6), 3));
  geo.setAttribute("color",     new THREE.BufferAttribute(new Float32Array([cA.r,cA.g,cA.b, cB.r,cB.g,cB.b]), 3));
  geo.setAttribute("aProgress", new THREE.BufferAttribute(new Float32Array([0, 1]), 1));
  return new THREE.Line(geo, new THREE.ShaderMaterial({
    uniforms: { uTime:{ value: 0 }, uSpeed:{ value: prefs.pulseSpeed }, uPulse:{ value: prefs.pulses ? 1 : 0 } },
    vertexShader: EDGE_VERT, fragmentShader: EDGE_FRAG, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
}

function buildStarField(scale) {
  const grp = new THREE.Group();
  [{ count: 2000, size: 0.55, spread: 1400, a: 0.10 }, { count: 600, size: 0.90, spread: 900, a: 0.18 }, { count: 120, size: 1.50, spread: 500, a: 0.38 }]
  .forEach(l => {
    const count = Math.round(l.count * scale);
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i++) pos[i] = (Math.random() - 0.5) * l.spread;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    grp.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: l.size, color: 0xaaccff, transparent: true, opacity: l.a, sizeAttenuation: true, blending: THREE.AdditiveBlending, depthWrite: false })));
  });
  return grp;
}

// ── UI atoms ──────────────────────────────────────────────────────────────────
const FONT = "'JetBrains Mono','Fira Code',monospace";
function Row({ label, children }) {
  return <label className="mm-row"><span>{label}</span>{children}</label>;
}
function Toggle({ on, onChange }) {
  return <button type="button" className={"mm-toggle" + (on ? " on" : "")} onClick={() => onChange(!on)}><i /></button>;
}
function Seg({ value, options, onChange }) {
  return (
    <div className="mm-seg">
      {options.map(o => <button key={o} type="button" className={value === o ? "on" : ""} onClick={() => onChange(o)}>{o}</button>)}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────────────────
export default function MindMap({ researchNodes = [], onClose }) {
  const mountRef = useRef(null);
  const stateRef = useRef({});
  const videoRef = useRef(null);
  const handRef  = useRef(null);

  const [prefs,     setPrefsState] = useState(loadPrefs);
  const prefsRef = useRef(prefs);
  const setPrefs = useCallback(patch => setPrefsState(p => { const n = { ...p, ...patch }; prefsRef.current = n; savePrefs(n); return n; }), []);

  const [nodeCount, setNodeCount] = useState(0);
  const [grabbed,   setGrabbed]   = useState(null);
  const [selected,  setSelected]  = useState(null);   // node id
  const [handOn,    setHandOn]    = useState(false);
  const [gesture,   setGesture]   = useState("none");
  const [open,      setOpen]      = useState(false);
  const [fps,       setFps]       = useState(0);
  const [newLabel,  setNewLabel]  = useState("");
  const [newGroup,  setNewGroup]  = useState("data");
  const [newLink,   setNewLink]   = useState("NEXT");
  const [graph,     setGraph]     = useState({ ids: [], byId: {} });   // render-safe snapshot of the graph

  // ── Scene bootstrap ──────────────────────────────────────────────────────
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const p0 = prefsRef.current;
    const q0 = QUALITY[p0.quality] || QUALITY.balanced;
    const W = el.clientWidth, H = el.clientHeight;

    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, q0.dpr));
    renderer.setSize(W, H);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const css2d = new CSS2DRenderer();
    css2d.setSize(W, H);
    css2d.domElement.style.cssText = "position:absolute;top:0;left:0;pointer-events:none;overflow:hidden;";
    el.appendChild(css2d.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x03030c);
    scene.fog = new THREE.FogExp2(0x03030c, 0.00085);

    const camera = new THREE.PerspectiveCamera(55, W / H, 0.5, 3000);
    camera.position.copy(LAYOUTS[p0.topology]?.cam || LAYOUTS.decentralized.cam);
    const camLerpTo = camera.position.clone();

    scene.add(new THREE.AmbientLight(0x101020, 0.7));
    const pl1 = new THREE.PointLight(0x00d4ff, 1.1, 800); pl1.position.set(0, 200, 150);   scene.add(pl1);
    const pl2 = new THREE.PointLight(0xb060ff, 0.6, 600); pl2.position.set(-200, -100, 0); scene.add(pl2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.04;
    controls.minDistance = 40; controls.maxDistance = 1200;
    controls.autoRotate = p0.autoRotate; controls.autoRotateSpeed = p0.rotateSpeed;

    const stars = buildStarField(q0.stars);
    stars.visible = p0.stars;
    scene.add(stars);

    // ── Post-processing (every pass individually switchable) ────────────────
    const hdrTarget = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat });
    const composer = new EffectComposer(renderer, hdrTarget);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(W, H);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), p0.bloomStr, 0.38, 0.35);
    bloom.enabled = p0.bloom;
    composer.addPass(bloom);
    const bokeh = new BokehPass(scene, camera, { focus: 230.0, aperture: 0.00014, maxblur: 0.005 });
    bokeh.enabled = p0.dof;
    composer.addPass(bokeh);
    const aberr = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uOffset: { value: 0.0016 } }, vertexShader: ABERR_VERT, fragmentShader: ABERR_FRAG });
    aberr.enabled = p0.aberration;
    composer.addPass(aberr);
    composer.addPass(new OutputPass());

    // ── Graph ────────────────────────────────────────────────────────────────
    const g0 = loadGraph();
    const nodes = g0.nodes.map(n => ({ ...n }));
    const links = g0.links.map(([s, t]) => ({ source: s, target: t }));
    const nodeMap = new Map();
    const meshes = [];
    const edgeMeshes = [];
    const meshOpts = () => ({ segs: (QUALITY[prefsRef.current.quality] || QUALITY.balanced).segs, colors: prefsRef.current.colors, labelSize: prefsRef.current.labelSize });

    function addNodeMesh(n) {
      const m = buildNodeMesh(n, meshOpts());
      m.traverse(c => { if (c.userData.isRing) c.visible = prefsRef.current.rings; });
      if (n.x !== undefined) m.position.set(n.x, n.y, n.z);
      scene.add(m);
      nodeMap.set(n.id, { node: n, mesh: m });
      meshes.push(m);
      return m;
    }
    function addEdgeMesh(l) {
      const idOf = x => (typeof x === "object" ? x.id : x);
      const e = buildEdgeMesh(idOf(l.source), idOf(l.target), nodes, prefsRef.current.colors, prefsRef.current);
      scene.add(e);
      edgeMeshes.push({ line: e, link: l });
    }
    nodes.forEach(addNodeMesh);
    links.forEach(addEdgeMesh);

    function syncEdges() {
      edgeMeshes.forEach(({ line, link }) => {
        const sn = typeof link.source === "object" ? link.source : nodes.find(n => n.id === link.source);
        const tn = typeof link.target === "object" ? link.target : nodes.find(n => n.id === link.target);
        if (!sn || !tn) return;
        const pos = line.geometry.attributes.position.array;
        pos[0] = sn.x||0; pos[1] = sn.y||0; pos[2] = sn.z||0;
        pos[3] = tn.x||0; pos[4] = tn.y||0; pos[5] = tn.z||0;
        line.geometry.attributes.position.needsUpdate = true;
      });
    }

    const lay = LAYOUTS[p0.topology] || LAYOUTS.decentralized;
    const sim = forceSimulation(nodes)
      .numDimensions(3)
      .force("link",    forceLink(links).id(d => d.id).distance(lay.dist))
      .force("charge",  forceManyBody().strength(lay.charge))
      .force("center",  forceCenter(0, 0, 0).strength(lay.center))
      .force("collide", forceCollide(28))
      .alpha(1).alphaDecay(0.012)
      .on("tick", () => {
        nodes.forEach(n => { const e = nodeMap.get(n.id); if (e) e.mesh.position.set(n.x||0, n.y||0, n.z||0); });
        syncEdges();
      });

    // ── Render loop (frame-capped, pauses when tab hidden) ───────────────────
    let raf, last = 0, frames = 0, fpsT0 = performance.now();
    const clock = new THREE.Clock();
    function animate(now = 0) {
      raf = requestAnimationFrame(animate);
      const pr = prefsRef.current;
      if (document.hidden) return;
      const minDt = 1000 / (pr.fpsCap || 60) - 2;
      if (now - last < minDt) return;
      last = now;
      const t = clock.getElapsedTime();
      meshes.forEach(grp => grp.children.forEach(c => {
        if (c.material?.uniforms?.uTime) c.material.uniforms.uTime.value = t;
        if (c.userData.ringSpeed && pr.rings) { c.rotation.x += c.userData.ringSpeed; c.rotation.y += c.userData.ringSpeed * 0.7; }
      }));
      edgeMeshes.forEach(({ line }) => { line.material.uniforms.uTime.value = t; });
      camera.position.lerp(camLerpTo, 0.030);
      controls.update();
      composer.render();
      if (pr.labels) css2d.render(scene, camera);
      frames++;
      if (now - fpsT0 > 1000) { setFps(Math.round(frames * 1000 / (now - fpsT0))); frames = 0; fpsT0 = now; }
    }
    animate();

    function applyQuality() {
      const q = QUALITY[prefsRef.current.quality] || QUALITY.balanced;
      const W2 = el.clientWidth, H2 = el.clientHeight;
      const dpr = Math.min(window.devicePixelRatio, q.dpr);
      renderer.setPixelRatio(dpr); renderer.setSize(W2, H2);
      composer.setPixelRatio(dpr); composer.setSize(W2, H2);
      css2d.setSize(W2, H2);
      camera.aspect = W2 / H2; camera.updateProjectionMatrix();
    }
    function onResize() { applyQuality(); }
    window.addEventListener("resize", onResize);

    // ── Mouse: drag nodes / select on click ──────────────────────────────────
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let dragEntry = null, downAt = null, moved = false;
    const dragPlane = new THREE.Plane();
    const dragPt = new THREE.Vector3();
    const spheres = () => meshes.map(g => g.children.find(c => c.userData.isNode)).filter(Boolean);
    const setMouse = e => { const r = el.getBoundingClientRect(); mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.y = -((e.clientY - r.top) / r.height) * 2 + 1; };
    let hoverTick = 0;

    el.addEventListener("mousemove", e => {
      setMouse(e);
      if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) moved = true;
      if (dragEntry) {
        raycaster.setFromCamera(mouse, camera);
        raycaster.ray.intersectPlane(dragPlane, dragPt);
        dragEntry.node.x = dragEntry.node.fx = dragPt.x;
        dragEntry.node.y = dragEntry.node.fy = dragPt.y;
        dragEntry.node.z = dragEntry.node.fz = dragPt.z;
        sim.alpha(0.08).restart();
        return;
      }
      if (++hoverTick % 3) return;   // hover raycast every 3rd move event
      raycaster.setFromCamera(mouse, camera);
      el.style.cursor = raycaster.intersectObjects(spheres()).length ? "grab" : "default";
    });
    el.addEventListener("mousedown", e => {
      if (e.target !== renderer.domElement) return;
      setMouse(e); downAt = [e.clientX, e.clientY]; moved = false;
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObjects(spheres());
      if (hits.length) {
        controls.enabled = false;
        const entry = [...nodeMap.values()].find(v => v.mesh === hits[0].object.parent);
        if (entry) { dragEntry = entry; dragPlane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), hits[0].point); }
      }
    });
    el.addEventListener("mouseup", () => {
      controls.enabled = true;
      if (dragEntry) {
        if (!moved) select(dragEntry.node.id);
        dragEntry.node.fx = dragEntry.node.fy = dragEntry.node.fz = null;
        dragEntry = null;
        sim.alpha(0.25).restart();
      } else if (downAt && !moved) select(null);
      downAt = null;
    });

    let curSel = null;
    function select(id) {
      curSel = id;
      nodeMap.forEach(({ mesh }) => { const s = mesh.children.find(c => c.userData.isNode); if (s) s.material.uniforms.uSel.value = mesh.userData.nodeId === id ? 1 : 0; });
      setSelected(id);
    }

    // ── Graph editing API (used by the panel) ────────────────────────────────
    const publish = () => setGraph({ ids: nodes.map(n => n.id), byId: Object.fromEntries(nodes.map(n => [n.id, { id: n.id, label: n.label, group: n.group, val: n.val }])) });
    const api = {
      addNode(label, group, linkTo) {
        const base = label.trim(); if (!base) return;
        let id = base, i = 2; while (nodeMap.has(id)) id = `${base} ${i++}`;
        const anchor = nodeMap.get(linkTo)?.node;
        const n = { id, label: base, group, val: 10, x: (anchor?.x||0) + (Math.random()-0.5)*40, y: (anchor?.y||0) + (Math.random()-0.5)*40, z: (anchor?.z||0) + (Math.random()-0.5)*40 };
        nodes.push(n); addNodeMesh(n);
        if (anchor) { const l = { source: id, target: linkTo }; links.push(l); addEdgeMesh(l); }
        sim.nodes(nodes).force("link", forceLink(links).id(d => d.id).distance((LAYOUTS[prefsRef.current.topology] || LAYOUTS.decentralized).dist)).alpha(0.6).restart();
        saveGraph(nodes, links); setNodeCount(nodes.length); publish(); select(id);
      },
      removeNode(id) {
        const entry = nodeMap.get(id); if (!entry) return;
        scene.remove(entry.mesh); disposeGroup(entry.mesh);
        meshes.splice(meshes.indexOf(entry.mesh), 1); nodeMap.delete(id);
        nodes.splice(nodes.findIndex(n => n.id === id), 1);
        const idOf = x => (typeof x === "object" ? x.id : x);
        for (let k = edgeMeshes.length - 1; k >= 0; k--) {
          const { line, link } = edgeMeshes[k];
          if (idOf(link.source) === id || idOf(link.target) === id) {
            scene.remove(line); line.geometry.dispose(); line.material.dispose();
            edgeMeshes.splice(k, 1); links.splice(links.indexOf(link), 1);
          }
        }
        sim.nodes(nodes).force("link", forceLink(links).id(d => d.id).distance((LAYOUTS[prefsRef.current.topology] || LAYOUTS.decentralized).dist)).alpha(0.4).restart();
        saveGraph(nodes, links); setNodeCount(nodes.length); publish(); select(null);
      },
      updateNode(id, patch) {
        const entry = nodeMap.get(id); if (!entry) return;
        Object.assign(entry.node, patch);
        const { x, y, z } = entry.node;
        scene.remove(entry.mesh); disposeGroup(entry.mesh); meshes.splice(meshes.indexOf(entry.mesh), 1);
        nodeMap.delete(id);
        addNodeMesh(Object.assign(entry.node, { x, y, z }));
        // recolor touching edges
        const idOf = v => (typeof v === "object" ? v.id : v);
        edgeMeshes.forEach(({ line, link }) => {
          if (idOf(link.source) === id || idOf(link.target) === id) {
            const cA = nodeColor(nodes.find(n => n.id === idOf(link.source))?.group, prefsRef.current.colors);
            const cB = nodeColor(nodes.find(n => n.id === idOf(link.target))?.group, prefsRef.current.colors);
            line.geometry.attributes.color.array.set([cA.r,cA.g,cA.b, cB.r,cB.g,cB.b]); line.geometry.attributes.color.needsUpdate = true;
          }
        });
        saveGraph(nodes, links); publish(); select(id);
      },
      rebuildAll() {   // colors / quality / label size changed
        const keep = curSel;
        [...nodeMap.keys()].forEach(id => api.updateNode(id, {}));
        edgeMeshes.forEach(({ line }) => { line.material.uniforms.uSpeed.value = prefsRef.current.pulseSpeed; line.material.uniforms.uPulse.value = prefsRef.current.pulses ? 1 : 0; });
        select(keep);
      },
      resetGraph() {
        [...nodeMap.keys()].forEach(id => api.removeNode(id));
        const g = { nodes: DEFAULT_NODES.map(n => ({ ...n })), links: DEFAULT_LINKS.map(l => [...l]) };
        g.nodes.forEach(n => { nodes.push(n); addNodeMesh(n); });
        g.links.forEach(([s, t]) => { const l = { source: s, target: t }; links.push(l); addEdgeMesh(l); });
        sim.nodes(nodes).force("link", forceLink(links).id(d => d.id).distance(120)).alpha(1).restart();
        saveGraph(nodes, links); setNodeCount(nodes.length); publish();
      },
      applyQuality, select,
    };

    stateRef.current = { renderer, css2d, scene, camera, controls, sim, nodes, links, nodeMap, meshes, edgeMeshes, camLerpTo, composer, bloom, bokeh, aberr, stars, api };
    setNodeCount(nodes.length); publish();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      controls.dispose(); composer.dispose(); renderer.dispose();
      if (el.contains(renderer.domElement)) el.removeChild(renderer.domElement);
      if (el.contains(css2d.domElement))    el.removeChild(css2d.domElement);
    };
  }, []);

  // ── Live prefs → scene ───────────────────────────────────────────────────
  const prevQ = useRef(prefs.quality), prevC = useRef(JSON.stringify(prefs.colors)), prevL = useRef(prefs.labelSize);
  useEffect(() => {
    const s = stateRef.current; if (!s.renderer) return;
    s.bloom.enabled = prefs.bloom; s.bloom.strength = prefs.bloomStr;
    s.bokeh.enabled = prefs.dof; s.aberr.enabled = prefs.aberration;
    s.stars.visible = prefs.stars;
    s.controls.autoRotate = prefs.autoRotate; s.controls.autoRotateSpeed = prefs.rotateSpeed;
    s.css2d.domElement.style.display = prefs.labels ? "" : "none";
    s.meshes.forEach(g => g.children.forEach(c => { if (c.userData.isRing) c.visible = prefs.rings; }));
    s.edgeMeshes.forEach(({ line }) => { line.material.uniforms.uSpeed.value = prefs.pulseSpeed; line.material.uniforms.uPulse.value = prefs.pulses ? 1 : 0; });
    const cj = JSON.stringify(prefs.colors);
    if (prefs.quality !== prevQ.current) { prevQ.current = prefs.quality; s.api.applyQuality(); s.api.rebuildAll(); }
    else if (cj !== prevC.current || prefs.labelSize !== prevL.current) { prevC.current = cj; prevL.current = prefs.labelSize; s.api.rebuildAll(); }
  }, [prefs]);

  // ── Topology switch ──────────────────────────────────────────────────────
  const switchTopology = useCallback(t => {
    setPrefs({ topology: t });
    const { sim, camLerpTo, links } = stateRef.current;
    if (!sim) return;
    const cfg = LAYOUTS[t];
    sim.force("charge", forceManyBody().strength(cfg.charge))
       .force("center", forceCenter(0, 0, 0).strength(cfg.center))
       .force("link",   forceLink(links).id(d => d.id).distance(cfg.dist))
       .alpha(0.85).restart();
    camLerpTo?.copy(cfg.cam);
  }, [setPrefs]);

  // ── Merge live research nodes ────────────────────────────────────────────
  useEffect(() => {
    const s = stateRef.current;
    if (!s.scene || !researchNodes.length) return;
    researchNodes.filter(n => n.status === "done" && !s.nodeMap.has(n.id)).forEach(rn => {
      s.api.addNode(rn.query.slice(0, 18), "agent", rn.parent && s.nodeMap.has(rn.parent) ? rn.parent : "NEXT");
    });
  }, [researchNodes]);

  // ── MediaPipe hands (unchanged) ──────────────────────────────────────────
  const toggleHand = useCallback(async () => {
    if (handOn) { setHandOn(false); handRef.current?.close?.(); handRef.current = null; return; }
    setHandOn(true);
    try {
      const { HandLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const fs = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm");
      const hl = await HandLandmarker.createFromOptions(fs, {
        baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task", delegate: "GPU" },
        runningMode: "VIDEO", numHands: 1, minHandDetectionConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      handRef.current = hl;
      const { camera, sim, nodes, nodeMap } = stateRef.current;
      const rc = new THREE.Raycaster();
      let lastMs = 0;
      const proc = () => {
        if (!handRef.current || !videoRef.current) return;
        const t = performance.now();
        if (t - lastMs < 60) { requestAnimationFrame(proc); return; }
        lastMs = t;
        const res = hl.detectForVideo(videoRef.current, t);
        const lm  = res?.landmarks?.[0];
        if (lm) {
          const tip = lm[8], thumb = lm[4];
          rc.setFromCamera(new THREE.Vector2(-(tip.x*2-1), -(tip.y*2-1)), camera);
          const spheres = [];
          stateRef.current.meshes?.forEach(g => g.traverse(c => { if (c.userData.isNode) spheres.push(c); }));
          const hits  = rc.intersectObjects(spheres);
          const pinch = Math.hypot(tip.x - thumb.x, tip.y - thumb.y);
          if (pinch < 0.065 && hits.length) {
            const entry = [...nodeMap.values()].find(v => v.mesh === hits[0].object.parent);
            if (entry) {
              const p = hits[0].point;
              entry.node.x = entry.node.fx = p.x; entry.node.y = entry.node.fy = p.y; entry.node.z = entry.node.fz = p.z;
              sim.alpha(0.06).restart(); setGrabbed(entry.node.id);
            }
          } else {
            nodes.forEach(n => { n.fx = n.fy = n.fz = null; });
            setGrabbed(null);
            if (hits.length) {
              const p = hits[0].point;
              nodes.forEach(n => {
                const dx = (n.x||0)-p.x, dy = (n.y||0)-p.y, dz = (n.z||0)-p.z;
                const d = Math.hypot(dx, dy, dz);
                if (d < 90 && d > 0.1) { const f = 28 / (d * d); n.vx = (n.vx||0) + dx*f; n.vy = (n.vy||0) + dy*f; n.vz = (n.vz||0) + dz*f; }
              });
              sim.alpha(0.04).restart();
            }
          }
          stateRef.current.camLerpTo?.setZ(THREE.MathUtils.clamp(200 + lm[0].z * -700, 60, 1000));
          setGesture(pinch < 0.065 ? "PINCH" : "OPEN");
        } else setGesture("NONE");
        requestAnimationFrame(proc);
      };
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      proc();
    } catch (e) { console.warn("MediaPipe:", e); setHandOn(false); }
  }, [handOn]);

  const selNode = selected ? graph.byId[selected] : null;
  const allIds  = graph.ids;
  const acc = "#00d4ff";

  return (
    <div style={{ position:"fixed", inset:0, zIndex:70, background:"#03030c" }}>
      <style>{`
        .mm-btn { font-family:${FONT}; font-size:7px; letter-spacing:.12em; text-transform:uppercase; background:transparent;
                  border:1px solid rgba(0,212,255,.14); color:rgba(0,212,255,.35); padding:4px 10px; border-radius:3px; cursor:pointer; transition:all .18s; }
        .mm-btn:hover, .mm-btn.on { background:rgba(0,212,255,.10); border-color:rgba(0,212,255,.45); color:rgba(0,212,255,.9); }
        .mm-btn.danger { border-color:rgba(239,68,68,.25); color:rgba(239,68,68,.6); } .mm-btn.danger:hover { background:rgba(239,68,68,.1); }
        .mm-panel { position:absolute; top:52px; right:12px; z-index:3; width:250px; max-height:calc(100% - 70px); overflow:auto;
                    background:rgba(3,3,12,.88); border:1px solid rgba(0,212,255,.18); backdrop-filter:blur(12px); border-radius:4px;
                    padding:10px 12px 12px; font-family:${FONT}; color:rgba(0,212,255,.8); font-size:8px; letter-spacing:.1em; }
        .mm-h { font-size:6px; letter-spacing:.26em; opacity:.45; margin:10px 0 4px; }
        .mm-row { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:4px 0; }
        .mm-row > span { opacity:.8; text-transform:uppercase; }
        .mm-row input[type=range] { width:100px; accent-color:${acc}; opacity:.75; }
        .mm-row input[type=color] { width:26px; height:16px; border:1px solid rgba(0,212,255,.3); background:transparent; padding:0; cursor:pointer; }
        .mm-row select, .mm-in { background:rgba(0,0,0,.5); color:${acc}; border:1px solid rgba(0,212,255,.3); font:inherit; font-size:8px; letter-spacing:.08em; padding:3px 5px; outline:none; }
        .mm-in { width:100%; box-sizing:border-box; } .mm-in::placeholder { color:rgba(0,212,255,.3); }
        .mm-toggle { width:26px; height:13px; border-radius:7px; border:1px solid rgba(0,212,255,.35); background:rgba(0,0,0,.4); position:relative; cursor:pointer; padding:0; }
        .mm-toggle i { position:absolute; top:2px; left:2px; width:7px; height:7px; border-radius:50%; background:rgba(0,212,255,.35); transition:left .15s; }
        .mm-toggle.on { border-color:${acc}; } .mm-toggle.on i { left:15px; background:${acc}; box-shadow:0 0 6px ${acc}; }
        .mm-seg { display:flex; gap:3px; } .mm-seg button { font:inherit; font-size:7px; text-transform:uppercase; letter-spacing:.08em; padding:3px 6px; cursor:pointer;
                  background:transparent; border:1px solid rgba(0,212,255,.18); color:rgba(0,212,255,.35); }
        .mm-seg button.on { background:rgba(0,212,255,.12); border-color:rgba(0,212,255,.5); color:${acc}; }
        .mm-colors { display:flex; gap:6px; flex-wrap:wrap; margin:4px 0; } .mm-colors label { display:flex; align-items:center; gap:3px; font-size:6px; text-transform:uppercase; opacity:.7; }
        .mm-colors input { width:18px; height:14px; border:1px solid rgba(255,255,255,.15); background:transparent; padding:0; cursor:pointer; }
      `}</style>

      <div ref={mountRef} style={{ position:"absolute", inset:0 }} />
      <video ref={videoRef} style={{ display:"none" }} playsInline muted />

      {/* ── Header bar ── */}
      <div style={{ position:"absolute", top:0, left:0, right:0, height:44, zIndex:2, display:"flex", alignItems:"center", justifyContent:"space-between",
        padding:"0 16px", backdropFilter:"blur(16px)", background:"rgba(3,3,12,0.78)", borderBottom:"1px solid rgba(255,255,255,0.04)" }}>
        <div style={{ display:"flex", alignItems:"center", gap:12 }}>
          <span style={{ fontFamily:FONT, fontSize:9, letterSpacing:"0.28em", color:"rgba(0,212,255,0.55)" }}>◈ SPATIAL · {nodeCount} NODES</span>
          <span style={{ fontFamily:FONT, fontSize:7, letterSpacing:"0.1em", color: fps && fps < 30 ? "rgba(255,170,0,0.7)" : "rgba(255,255,255,0.22)" }}>{fps} FPS</span>
          {grabbed && <span style={{ fontSize:8, letterSpacing:"0.1em", fontFamily:"monospace", color:"#b060ff" }}>PINNED · {grabbed}</span>}
          {selected && !grabbed && <span style={{ fontSize:8, letterSpacing:"0.1em", fontFamily:"monospace", color:"rgba(0,212,255,0.7)" }}>SELECTED · {selected}</span>}
        </div>
        <div style={{ display:"flex", gap:6 }}>
          {["centralized","decentralized","distributed"].map(t => (
            <button key={t} className={"mm-btn" + (prefs.topology===t ? " on" : "")} onClick={() => switchTopology(t)}>{t}</button>
          ))}
        </div>
        <div style={{ display:"flex", gap:8, alignItems:"center" }}>
          <button className={"mm-btn" + (prefs.autoRotate ? " on" : "")} onClick={() => setPrefs({ autoRotate: !prefs.autoRotate })}>↻ orbit</button>
          <button className={"mm-btn" + (handOn ? " on" : "")} style={{ borderColor:"rgba(176,96,255,.25)", color: handOn ? "#b060ff" : "rgba(176,96,255,.4)" }} onClick={toggleHand}>{handOn ? `✋ ${gesture}` : "✋ track"}</button>
          <button className={"mm-btn" + (open ? " on" : "")} onClick={() => setOpen(o => !o)}>⚙ settings</button>
          <button onClick={onClose} style={{ width:22, height:22, borderRadius:"50%", background:"rgba(239,68,68,0.06)", border:"1px solid rgba(239,68,68,0.22)",
            color:"rgba(239,68,68,0.5)", cursor:"pointer", fontSize:9, display:"flex", alignItems:"center", justifyContent:"center" }}>✕</button>
        </div>
      </div>

      {/* ── Settings panel ── */}
      {open && (
        <div className="mm-panel">
          <div className="mm-h">PERFORMANCE</div>
          <Row label="quality"><Seg value={prefs.quality} options={["low","balanced","high"]} onChange={v => setPrefs({ quality: v })} /></Row>
          <Row label="fps cap"><Seg value={String(prefs.fpsCap)} options={["30","60"]} onChange={v => setPrefs({ fpsCap: +v })} /></Row>

          <div className="mm-h">EFFECTS</div>
          <Row label="bloom"><Toggle on={prefs.bloom} onChange={v => setPrefs({ bloom: v })} /></Row>
          <Row label="bloom str"><input type="range" min={0.3} max={3.5} step={0.05} value={prefs.bloomStr} onChange={e => setPrefs({ bloomStr: +e.target.value })} /></Row>
          <Row label="depth of field"><Toggle on={prefs.dof} onChange={v => setPrefs({ dof: v })} /></Row>
          <Row label="aberration"><Toggle on={prefs.aberration} onChange={v => setPrefs({ aberration: v })} /></Row>
          <Row label="stars"><Toggle on={prefs.stars} onChange={v => setPrefs({ stars: v })} /></Row>
          <Row label="rings"><Toggle on={prefs.rings} onChange={v => setPrefs({ rings: v })} /></Row>
          <Row label="edge pulses"><Toggle on={prefs.pulses} onChange={v => setPrefs({ pulses: v })} /></Row>
          <Row label="pulse speed"><input type="range" min={0.05} max={1.2} step={0.01} value={prefs.pulseSpeed} onChange={e => setPrefs({ pulseSpeed: +e.target.value })} /></Row>

          <div className="mm-h">MOTION</div>
          <Row label="auto-rotate"><Toggle on={prefs.autoRotate} onChange={v => setPrefs({ autoRotate: v })} /></Row>
          <Row label="rotate speed"><input type="range" min={0.1} max={4} step={0.1} value={prefs.rotateSpeed} onChange={e => setPrefs({ rotateSpeed: +e.target.value })} /></Row>

          <div className="mm-h">LABELS</div>
          <Row label="show"><Toggle on={prefs.labels} onChange={v => setPrefs({ labels: v })} /></Row>
          <Row label="size"><input type="range" min={7} max={16} step={1} value={prefs.labelSize} onChange={e => setPrefs({ labelSize: +e.target.value })} /></Row>

          <div className="mm-h">COLORS</div>
          <div className="mm-colors">
            {GROUPS.map(g => (
              <label key={g}><input type="color" value={groupHex(g, prefs.colors)} onChange={e => setPrefs({ colors: { ...prefs.colors, [g]: e.target.value } })} />{g}</label>
            ))}
          </div>

          <div className="mm-h">GRAPH · ADD NODE</div>
          <form onSubmit={e => { e.preventDefault(); stateRef.current.api?.addNode(newLabel, newGroup, newLink); setNewLabel(""); }}>
            <input className="mm-in" value={newLabel} onChange={e => setNewLabel(e.target.value)} placeholder="LABEL" />
            <div className="mm-row">
              <select value={newGroup} onChange={e => setNewGroup(e.target.value)}>{GROUPS.map(g => <option key={g} value={g}>{g}</option>)}</select>
              <select value={newLink} onChange={e => setNewLink(e.target.value)}>{allIds.map(id => <option key={id} value={id}>→ {id}</option>)}</select>
              <button className="mm-btn on" type="submit">add</button>
            </div>
          </form>

          {selNode && (
            <>
              <div className="mm-h">SELECTED · {selNode.id}</div>
              <input className="mm-in" defaultValue={selNode.label} key={selNode.id}
                onBlur={e => { if (e.target.value.trim() && e.target.value !== selNode.label) { stateRef.current.api.updateNode(selNode.id, { label: e.target.value.trim() }); } }}
                onKeyDown={e => { if (e.key === "Enter") e.target.blur(); }} />
              <div className="mm-row">
                <select value={selNode.group} onChange={e => { stateRef.current.api.updateNode(selNode.id, { group: e.target.value }); }}>
                  {GROUPS.map(g => <option key={g} value={g}>{g}</option>)}
                </select>
                <input type="range" min={5} max={26} step={1} value={selNode.val} style={{ width:60 }}
                  onChange={e => { stateRef.current.api.updateNode(selNode.id, { val: +e.target.value }); }} />
                <button className="mm-btn danger" onClick={() => { stateRef.current.api.removeNode(selNode.id); }}>delete</button>
              </div>
            </>
          )}
          {!selNode && <div style={{ fontSize:6, opacity:.4, marginTop:4 }}>CLICK A NODE TO EDIT IT · DRAG TO PIN</div>}

          <div className="mm-row" style={{ marginTop:10 }}>
            <button className="mm-btn" onClick={() => { const { topology } = prefs; setPrefsState(() => { const n = { ...MM_DEFAULTS, topology }; prefsRef.current = n; savePrefs(n); return n; }); }}>reset settings</button>
            <button className="mm-btn danger" onClick={() => { stateRef.current.api?.resetGraph(); }}>reset graph</button>
          </div>
        </div>
      )}

      {/* ── Legend ── */}
      <div style={{ position:"absolute", bottom:20, right:16, zIndex:2, display:"flex", flexDirection:"column", gap:5 }}>
        {GROUPS.map(g => { const c = groupHex(g, prefs.colors); return (
          <div key={g} style={{ display:"flex", alignItems:"center", gap:7 }}>
            <div style={{ width:5, height:5, borderRadius:"50%", background:c, boxShadow:`0 0 4px ${c}` }} />
            <span style={{ fontSize:7, letterSpacing:"0.08em", textTransform:"uppercase", fontFamily:FONT, color:"rgba(255,255,255,0.20)" }}>{g}</span>
          </div>
        ); })}
      </div>

      <div style={{ position:"absolute", bottom:58, left:"50%", transform:"translateX(-50%)", fontSize:26, fontWeight:700, letterSpacing:"0.45em",
        fontFamily:FONT, color:"rgba(0,212,255,0.03)", textTransform:"uppercase", pointerEvents:"none", zIndex:1 }}>{prefs.topology}</div>
    </div>
  );
}
