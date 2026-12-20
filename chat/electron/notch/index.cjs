'use strict';
/**
 * The notch window: transparent, always on top, fixed size. The island is drawn and
 * animated by the page inside it; everything outside the island is click-through.
 */
const { BrowserWindow, ipcMain, screen, shell } = require('electron');
const { readGeometry } = require('./geometry.cjs');

const RETRY_MS = 3000;
const DISPLAY_EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];

/** pageFile: absolute path of the bundled notch.html, so the island works with the backend down. */
function createNotch({ backendUrl, preloadPath, getMode, pageFile, onFocusReleased = () => {} }) {
  let win = null, geometry = null, geometryRun = 0;
  let stealth = false, focused = false, interactive = false;
  let ready = false, pendingSummon = false;       // ready: the page has subscribed to our events
  let activity = { state: 'idle', active: false };
  let retryTimer = null, displayTimer = null;
  const listeners = new Set();

  const alive = () => !!win && !win.isDestroyed();
  const fromUs = e => alive() && e.sender === win.webContents;
  const send = (channel, payload) => { if (alive()) win.webContents.send(channel, payload); };

  // ── Mouse and focus ──────────────────────────────────────────────────────
  function applyMouse() {
    if (!alive()) return;
    if (interactive && (focused || !stealth)) win.setIgnoreMouseEvents(false);
    else if (stealth && !focused) win.setIgnoreMouseEvents(true);              // not even hover
    else win.setIgnoreMouseEvents(true, { forward: true });
  }
  function setFocus(focus) {
    if (!alive()) return;
    if (focus) {
      focused = true;
      win.setFocusable(true);
      win.show();
      win.focus();
      win.webContents.focus();
    } else if (focused) {
      focused = interactive = false;
      win.blur();
      win.setFocusable(false);
      onFocusReleased();
    }
    applyMouse();
  }

  // ── Geometry ─────────────────────────────────────────────────────────────
  async function refreshGeometry() {
    const run = ++geometryRun;
    const g = await readGeometry(screen.getPrimaryDisplay());
    if (run !== geometryRun) return geometry || g;
    geometry = g;
    if (alive()) { win.setBounds(g.window); send('notch:geometry', g); }
    return g;
  }
  const onDisplays = () => { clearTimeout(displayTimer); displayTimer = setTimeout(refreshGeometry, 400); };

  // ── Page loading ─────────────────────────────────────────────────────────
  function load() {
    ready = false;
    if (!alive()) return;
    const page = pageFile ? win.loadFile(pageFile, { query: { api: backendUrl } }) : win.loadURL(`${backendUrl}/notch.html`);
    page.catch(() => { /* did-fail-load handles it */ });
  }
  const retry = () => { clearTimeout(retryTimer); retryTimer = setTimeout(load, RETRY_MS); };

  // ── IPC ──────────────────────────────────────────────────────────────────
  const on = {
    'notch:interactive': (e, p) => { if (fromUs(e)) { interactive = !!p?.interactive; applyMouse(); } },
    'notch:focusable':   (e, p) => { if (fromUs(e)) setFocus(!!p?.focus); },
    'notch:activity':    (e, p) => {
      if (!fromUs(e)) return;
      activity = { state: String(p?.state || 'idle'), active: !!p?.active };
      listeners.forEach(cb => cb(activity));
    },
  };

  async function start() {
    if (alive()) return;
    stealth = !!getMode?.().stealth;
    const g = await refreshGeometry();
    for (const [ch, fn] of Object.entries(on)) ipcMain.on(ch, fn);
    // The page asks for geometry once it has subscribed, so this doubles as "ready".
    ipcMain.handle('notch:geometry-get', e => {
      if (fromUs(e)) {
        ready = true;
        if (pendingSummon) { pendingSummon = false; setTimeout(summon, 50); }
      }
      return geometry;
    });

    win = new BrowserWindow({
      ...g.window,
      title: 'NEXT',
      type: 'panel',
      show: false, frame: false, transparent: true, hasShadow: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      focusable: false, skipTaskbar: true, alwaysOnTop: true,
      enableLargerThanScreen: true,        // allowed to sit over the menu bar
      backgroundColor: '#00000000',
      webPreferences: {
        preload: preloadPath, nodeIntegration: false, contextIsolation: true,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    applyMouse();

    const wc = win.webContents;
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    wc.on('page-title-updated', e => e.preventDefault());
    wc.on('did-fail-load', (_e, code, _d, _url, isMain) => { if (isMain && code !== -3) retry(); });
    wc.on('did-navigate', (_e, _url, status) => { if (status >= 400) retry(); });     // page not built yet
    wc.on('render-process-gone', retry);
    win.on('closed', () => { win = null; ready = false; });
    win.once('ready-to-show', () => { if (alive()) { win.showInactive(); win.setBounds(geometry.window); } });

    for (const ev of DISPLAY_EVENTS) screen.on(ev, onDisplays);
    load();
  }

  function summon() {
    if (!alive() || !ready) { pendingSummon = true; return; }
    setFocus(true);
    send('notch:summon', { focusInput: true });
  }
  function quickHide() {
    pendingSummon = false;
    send('notch:quick-hide');
    setFocus(false);
  }

  return {
    start,
    send,
    summon,
    quickHide,
    setStealth(v) { stealth = !!v; if (stealth) interactive = false; applyMouse(); },
    isActive: () => activity.active,
    onActivity(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    window: () => (alive() ? win : null),
    destroy() {
      clearTimeout(retryTimer); clearTimeout(displayTimer);
      for (const [ch, fn] of Object.entries(on)) ipcMain.removeListener(ch, fn);
      ipcMain.removeHandler('notch:geometry-get');
      for (const ev of DISPLAY_EVENTS) screen.removeListener(ev, onDisplays);
      listeners.clear();
      if (alive()) win.destroy();
      win = null;
    },
  };
}

module.exports = { createNotch };
