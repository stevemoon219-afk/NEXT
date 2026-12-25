'use strict';
/**
 * Bubble windows: one transparent window per display, drawn by overlay.html from the app
 * bundle. Items come from the backend (GET /api/overlay, long-polled). The windows never take
 * keyboard focus, and clicks pass through except while the pointer is over a bubble.
 */
const { BrowserWindow, ipcMain, screen } = require('electron');

const DISPLAY_EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];
const RETRY_MS = 3000;
const HIDE_PAINT_MS = 40;                     // two frames: enough for the hidden bubbles to leave the screen
const SHOWN_IN_STEALTH = new Set(['lock']);   // docs/overlay-spec.md section 5
// The backend only takes approvals from the app, which it knows by its user agent.
const HEADERS = { 'Content-Type': 'application/json', 'User-Agent': `NEXT Electron/${process.versions.electron}` };

function createOverlay({ backendUrl, pageFile, preloadPath, getMode = () => ({}), log = console.warn }) {
  const wins = new Map();                     // display id -> { win, ready, crashed }
  const placed = new Map();                   // item id -> display id, for items that don't name one
  let data = { version: -1, state: {} };
  let stopped = false, paused = false, abort = null, wake = null;

  const alive = e => !!e && !e.win.isDestroyed();
  const entryOf = sender => [...wins.values()].find(e => alive(e) && e.win.webContents === sender);

  // ── What to show where ───────────────────────────────────────────────────
  function displayFor(item) {
    if (item.display_id && wins.has(item.display_id)) return item.display_id;
    if (!wins.has(placed.get(item.id))) placed.set(item.id, screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id);
    return placed.get(item.id);
  }
  function paint() {
    const items = Object.values(data.state || {});
    const capturing = items.filter(i => i.kind === 'capture');
    const stealth = !!getMode().stealth;
    const visible = items.filter(i => i.kind !== 'capture' && (!stealth || SHOWN_IN_STEALTH.has(i.kind)));
    for (const id of placed.keys()) if (!data.state[id]) placed.delete(id);
    for (const [id, e] of wins) {
      if (!alive(e) || !e.ready) continue;
      const mine = visible.filter(i => displayFor(i) === id);
      const area = screen.getAllDisplays().find(d => d.id === id);
      e.win.webContents.send('overlay:items', {
        items: mine,
        inset: area ? { top: area.workArea.y - area.bounds.y, right: area.bounds.x + area.bounds.width - area.workArea.x - area.workArea.width } : { top: 0, right: 0 },
      });
      if (mine.length && !capturing.length) { if (!e.win.isVisible()) e.win.showInactive(); } else hide(e);
    }
    for (const c of capturing) setTimeout(() => post('/api/overlay/event', { id: c.id, type: 'hidden' }).catch(() => {}), HIDE_PAINT_MS);
  }
  function hide(e) {
    if (!alive(e)) return;
    if (e.win.isVisible()) e.win.hide();
    e.win.setIgnoreMouseEvents(true, { forward: true });
  }

  // ── Windows ──────────────────────────────────────────────────────────────
  function makeWindow(display) {
    const win = new BrowserWindow({
      ...display.bounds,
      title: 'NEXT', type: 'panel',
      transparent: true, frame: false, show: false, focusable: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      hasShadow: false, skipTaskbar: true, enableLargerThanScreen: true, backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      },
    });
    const entry = { win, ready: false, crashed: false };
    win.setIgnoreMouseEvents(true, { forward: true });
    win.setAlwaysOnTop(true, 'pop-up-menu');         // below the agent cursors, which are at screen-saver
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    const wc = win.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', e => e.preventDefault());
    wc.on('page-title-updated', e => e.preventDefault());
    wc.on('render-process-gone', () => {             // reload once, then stay off
      entry.ready = false;
      hide(entry);
      if (entry.crashed || stopped) { log('[overlay] the bubble page crashed twice; bubbles are off on this display'); return; }
      entry.crashed = true;
      load(win);
    });
    load(win);
    return entry;
  }
  function load(win) {
    const page = pageFile ? win.loadFile(pageFile) : win.loadURL(`${backendUrl}/overlay.html`);
    page.catch(e => log(`[overlay] page didn't load: ${e.message}`));
  }
  function syncDisplays() {
    const displays = screen.getAllDisplays();
    for (const [id, e] of wins) {
      if (!displays.some(d => d.id === id)) { if (alive(e)) e.win.destroy(); wins.delete(id); }
    }
    for (const d of displays) {
      const e = wins.get(d.id);
      if (alive(e)) e.win.setBounds(d.bounds); else wins.set(d.id, makeWindow(d));
    }
    paint();
  }

  // ── Backend ──────────────────────────────────────────────────────────────
  async function post(path, body) {
    const r = await fetch(backendUrl + path, { method: 'POST', headers: HEADERS, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  }
  const sleep = ms => new Promise(r => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });

  async function poll() {
    while (!stopped) {
      if (paused) { await sleep(RETRY_MS); continue; }
      try {
        abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), 30000);
        const r = await fetch(`${backendUrl}/api/overlay?since=${data.version}`, { signal: abort.signal, headers: HEADERS });
        clearTimeout(timer);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const next = await r.json();
        if (!paused && next.version !== data.version) { data = next; paint(); }
      } catch {
        if (stopped || paused) continue;
        clear();                              // backend down: nothing on screen could be answered
        await sleep(RETRY_MS);
      }
    }
  }
  /** Take everything down now. The next poll starts from scratch. */
  function clear() {
    data = { version: -1, state: {} };
    placed.clear();
    for (const e of wins.values()) hide(e);
    paint();
  }

  // ── The page ─────────────────────────────────────────────────────────────
  const on = {
    'overlay:interactive': (e, p) => {
      const w = entryOf(e.sender);
      if (w) w.win.setIgnoreMouseEvents(!(p?.interactive && w.win.isVisible()), { forward: true });
    },
    'overlay:action': (e, p) => {
      const item = entryOf(e.sender) && data.state[p?.id];
      if (item?.kind !== 'approve' || !item.actions.includes(p.action)) return;
      post(`/api/approvals/${encodeURIComponent(item.id)}`, { allow: p.action === 'allow_once' })
        .catch(err => { if (!e.sender.isDestroyed()) e.sender.send('overlay:failed', { id: item.id, error: err.message }); });
    },
  };

  return {
    start() {
      for (const [ch, fn] of Object.entries(on)) ipcMain.on(ch, fn);
      ipcMain.handle('overlay:ready', e => { const w = entryOf(e.sender); if (w) { w.ready = true; setImmediate(paint); } });
      syncDisplays();
      for (const ev of DISPLAY_EVENTS) screen.on(ev, syncDisplays);
      poll();
    },
    clear,
    refresh: paint,                           // stealth changed
    /** Emergency stop: down at once, and nothing comes back until resume(). */
    pause()  { paused = true; clear(); try { abort?.abort(); } catch { /* ignore */ } },
    resume() { paused = false; wake?.(); },
    windows: () => [...wins.values()].filter(alive).map(e => e.win),
    destroy() {
      stopped = true;
      wake?.();
      try { abort?.abort(); } catch { /* ignore */ }
      for (const [ch, fn] of Object.entries(on)) ipcMain.removeListener(ch, fn);
      ipcMain.removeHandler('overlay:ready');
      for (const ev of DISPLAY_EVENTS) screen.removeListener(ev, syncDisplays);
      for (const e of wins.values()) if (alive(e)) e.win.destroy();
      wins.clear();
    },
  };
}

module.exports = { createOverlay };
