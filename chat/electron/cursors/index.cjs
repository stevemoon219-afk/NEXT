'use strict';
/**
 * Agent cursors: one transparent, click-through window per display that draws the arrow of
 * each NEXT agent that's working. Positions come from the backend (GET /agents/cursors,
 * long-polled), in macOS points, the same coordinates Electron's screen module uses.
 *
 * The windows never take focus or mouse input, and they're hidden whenever no agent is working.
 */
const { BrowserWindow, screen } = require('electron');

const DISPLAY_EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];
const RETRY_MS = 3000;

// Steve's cursor: black arrowhead, thick rounded outline in the agent's colour.
// Its tip, (72, 12) in the viewBox, is the exact point the agent targets.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
  .cur { position: absolute; left: 0; top: 0; width: 32px; height: 28px; pointer-events: none;
         transition: transform 220ms cubic-bezier(.2,.8,.2,1), opacity 160ms ease;
         filter: drop-shadow(0 1px 2px rgba(0,0,0,.45)); will-change: transform; }
  .cur.off { opacity: 0; }
  .cur span { position: absolute; left: 26px; top: 26px; padding: 2px 8px; border-radius: 9px; border: 1.5px solid; white-space: nowrap;
         background: rgba(12,16,30,.94); color: #ebf0fc; font: 600 12px/1.4 -apple-system, sans-serif; }
  .cur span:empty { display: none; }
  .cur.flip span { left: auto; right: 26px; }
</style></head><body><script>
  const TIP_X = 17.1, TIP_Y = 3.4;   // tip of the path in CSS px at 32x28
  const els = {};
  function svg(color) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="28" viewBox="28 3 82 74">' +
      '<path d="M72 12 L101 68 L71 53 L37 53 Z" fill="#000000" stroke="' + color +
      '" stroke-width="8" stroke-linejoin="round"/></svg>';
  }
  window.render = function (data) {
    const ox = data.origin.x, oy = data.origin.y;
    for (const [id, c] of Object.entries(data.cursors)) {
      let el = els[id];
      if (!el) {
        el = els[id] = document.createElement('div');
        el.className = 'cur off';
        el.dataset.color = c.color;
        el.innerHTML = svg(c.color) + '<span></span>';
        document.body.appendChild(el);
      }
      if (el.dataset.color !== c.color) { el.dataset.color = c.color; el.innerHTML = svg(c.color) + '<span></span>'; }
      const tag = el.lastChild;
      tag.textContent = c.label || '';         // may hold words from the screen: text only, never HTML
      tag.style.borderColor = c.color;
      el.classList.toggle('flip', c.x - ox > innerWidth - 220);
      el.style.transform = 'translate(' + (c.x - ox - TIP_X) + 'px,' + (c.y - oy - TIP_Y) + 'px)';
      el.classList.toggle('off', !c.visible);
    }
  };
</script></body></html>`;
const PAGE_URL = 'data:text/html;charset=utf-8,' + encodeURIComponent(PAGE);

function createCursors({ backendUrl }) {
  const wins = new Map();          // display id -> { win, display, ready }
  let data = { version: -1, cursors: {} };
  let stopped = false, paused = false;
  let abort = null;

  function onDisplay(d, c) {
    const b = d.bounds;
    return c.x >= b.x && c.x < b.x + b.width && c.y >= b.y && c.y < b.y + b.height;
  }

  function makeWindow(display) {
    const b = display.bounds;
    const win = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height,
      transparent: true, frame: false, show: false, focusable: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      hasShadow: false, skipTaskbar: true, enableLargerThanScreen: true,
      backgroundColor: '#00000000',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    const entry = { win, display, ready: false };
    win.webContents.once('did-finish-load', () => { entry.ready = true; paint(); });
    win.loadURL(PAGE_URL);
    return entry;
  }

  function syncDisplays() {
    const displays = screen.getAllDisplays();
    const ids = new Set(displays.map(d => d.id));
    for (const [id, e] of wins) {
      if (!ids.has(id)) { if (!e.win.isDestroyed()) e.win.destroy(); wins.delete(id); }
    }
    for (const d of displays) {
      const e = wins.get(d.id);
      if (!e) { wins.set(d.id, makeWindow(d)); continue; }
      e.display = d;
      if (!e.win.isDestroyed()) e.win.setBounds(d.bounds);
    }
    paint();
  }

  function paint() {
    const all = Object.values(data.cursors || {});
    for (const e of wins.values()) {
      if (e.win.isDestroyed() || !e.ready) continue;
      const here = all.some(c => c.visible && onDisplay(e.display, c));
      const payload = { cursors: data.cursors || {}, origin: { x: e.display.bounds.x, y: e.display.bounds.y } };
      e.win.webContents.executeJavaScript(`window.render(${JSON.stringify(payload)})`).catch(() => {});
      if (here && !e.win.isVisible()) e.win.showInactive();
      // Let the fade-out finish before hiding the window.
      if (!here && e.win.isVisible()) setTimeout(() => {
        const still = Object.values(data.cursors || {}).some(c => c.visible && onDisplay(e.display, c));
        if (!still && !e.win.isDestroyed()) e.win.hide();
      }, 250);
    }
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function poll() {
    while (!stopped) {
      if (paused) { await sleep(100); continue; }
      try {
        abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 30000);
        const r = await fetch(`${backendUrl}/agents/cursors?since=${data.version}`, { signal: abort.signal });
        clearTimeout(timer);
        if (!r.ok) { await sleep(RETRY_MS); continue; }
        const next = await r.json();
        if (!paused && next.version !== data.version) { data = next; paint(); }
      } catch {
        // Backend down: hide any cursors that were showing, then retry.
        if (Object.values(data.cursors || {}).some(c => c.visible)) {
          data = { version: -1, cursors: {} };
          for (const e of wins.values()) if (!e.win.isDestroyed()) e.win.hide();
        }
        if (!stopped && !paused) await sleep(RETRY_MS);
      }
    }
  }

  return {
    start() {
      syncDisplays();
      for (const ev of DISPLAY_EVENTS) screen.on(ev, syncDisplays);
      poll();
    },
    /** Emergency stop: every arrow off the screen at once, none back until resume(). */
    pause() {
      paused = true;
      data = { version: -1, cursors: {} };
      for (const e of wins.values()) if (!e.win.isDestroyed()) e.win.hide();
      try { abort?.abort(); } catch { /* ignore */ }
    },
    resume() { paused = false; },
    destroy() {
      stopped = true;
      try { abort?.abort(); } catch { /* ignore */ }
      for (const ev of DISPLAY_EVENTS) screen.removeListener(ev, syncDisplays);
      for (const e of wins.values()) if (!e.win.isDestroyed()) e.win.destroy();
      wins.clear();
    },
  };
}

module.exports = { createCursors };
