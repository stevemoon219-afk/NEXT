'use strict';
/**
 * The large tutor bubble: one ordinary, focusable window that floats over the current app.
 * The page comes from the backend, because the whiteboard it sends to must have the same origin.
 * While the backend is down, the copy inside the app says so. The page is created on first use.
 */
const { app, BrowserWindow, ipcMain, screen, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { MIN, readState, restore, beside } = require('./geometry.cjs');

const RETRY_MS = 3000;

function createTutor({ backendUrl, pageFile, preloadPath, userDataPath, onMic = () => 'notch', onChange = () => {}, onDetached = () => {}, onHidden = () => {}, log = console.warn }) {
  const file = path.join(userDataPath, 'tutor-state.json');
  const home = new URL('/tutor.html', backendUrl).href;
  let win = null, state = load(), pending = null, ready = false, destroyed = false;
  let quitting = false;
  app.on('before-quit', () => { quitting = true; });
  let tailed = false, moved = false, saveTimer = null, retryTimer = null;

  function load() { try { return readState(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return readState(); } }
  function save(patch) {
    state = { ...state, ...patch };
    try { fs.mkdirSync(userDataPath, { recursive: true }); fs.writeFileSync(file, JSON.stringify(state)); } catch (e) { log(`[tutor] could not save its place: ${e.message}`); }
  }
  const alive = () => !!win && !win.isDestroyed();
  const fromUs = e => alive() && e.sender === win.webContents;
  const send = (channel, payload) => { if (alive()) win.webContents.send(channel, payload); };
  const visible = () => alive() && win.isVisible();

  // ── Page ─────────────────────────────────────────────────────────────────
  function loadPage() {
    ready = false;
    if (alive()) win.loadURL(home).catch(() => { /* did-fail-load handles it */ });
  }
  /** Show the bundled page, and go back to the real one once the backend answers. */
  function offline() {
    if (!alive()) return;
    ready = false;
    win.loadFile(pageFile).catch(e => log(`[tutor] page didn't load: ${e.message}`));
    clearTimeout(retryTimer);
    retryTimer = setTimeout(async function check() {
      if (!alive()) return;
      const up = await fetch(home, { signal: AbortSignal.timeout(2000) }).then(r => r.ok, () => false);
      if (up) loadPage(); else retryTimer = setTimeout(check, RETRY_MS);
    }, RETRY_MS);
  }

  function create() {
    win = new BrowserWindow({
      ...restore(state, areaOf(state)), minWidth: MIN.width, minHeight: MIN.height,
      title: 'NEXT Tutor', type: 'panel',
      show: false, frame: false, resizable: true, movable: true, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, roundedCorners: true, backgroundColor: '#050a18',
      webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false },
    });
    if (state.pinned) win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

    // These two fire only when Steve moves or resizes it himself.
    win.on('will-move', () => { moved = true; detach(); keep(); });
    win.on('will-resize', () => { keep(); });
    win.on('resize', onChange);
    win.on('close', e => { if (!destroyed && !quitting) { e.preventDefault(); hide(); } });   // ⌘W hides it, but it must not stop NEXT from quitting

    const wc = win.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      if (url === new URL('/hud/board', backendUrl).href) {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 900, height: 680, title: 'NEXT Whiteboard', backgroundColor: '#0a0d1a', webPreferences: { preload: undefined, contextIsolation: true, nodeIntegration: false } } };
      }
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('will-navigate', e => e.preventDefault());
    wc.on('page-title-updated', e => e.preventDefault());
    wc.on('did-fail-load', (_e, code, _d, url, isMain) => { if (isMain && code !== -3 && url.startsWith(backendUrl)) offline(); });
    wc.on('did-navigate', (_e, _url, status) => { if (status >= 400) offline(); });
    wc.on('render-process-gone', () => { onMic(false); if (!destroyed) retryTimer = setTimeout(loadPage, 1000); });
    loadPage();
  }
  const areaOf = s => (s.x == null ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) : screen.getDisplayMatching(s)).workArea;
  function keep() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!alive()) return;
      const b = win.getBounds();
      save({ width: b.width, height: b.height, ...(moved && { x: b.x, y: b.y }) });
    }, 400);
  }
  function detach() { if (tailed) { tailed = false; onDetached(); } }

  // ── Showing it ───────────────────────────────────────────────────────────
  /** what: { lesson } | { topic } | nothing. frame: the target it is about, in screen points. */
  function open({ lesson, topic, frame } = {}) {
    if (destroyed) return;
    if (lesson || topic) pending = { lesson, topic };
    if (!alive()) create();
    const area = frame && screen.getDisplayMatching({ x: Math.round(frame[0]), y: Math.round(frame[1]), width: Math.max(1, Math.round(frame[2])), height: Math.max(1, Math.round(frame[3])) }).workArea;
    const at = frame && beside(frame, state, area);
    tailed = !!frame;
    if (at) { moved = false; win.setBounds(at); }
    else if (!win.isVisible()) win.setBounds(restore(state, areaOf(state)));
    win.show();
    win.focus();
    if (ready && pending) { send('tutor:open', pending); pending = null; }
    onChange();
  }
  function hide() {
    if (!visible()) return;
    onMic(false);
    detach();
    win.hide();
    onChange();
    onHidden();
  }

  // ── IPC ──────────────────────────────────────────────────────────────────
  const handlers = {
    'tutor:ready': e => {
      if (!e.senderFrame?.url.startsWith(home)) return { pinned: state.pinned };      // the offline page: keep what's waiting
      ready = true;
      const first = pending || {};
      pending = null;
      return { ...first, pinned: state.pinned };
    },
    'tutor:mic': (_e, p) => ({ owner: onMic(!!p?.on && visible()) }),
    'tutor:pin': () => { save({ pinned: !state.pinned }); win.setAlwaysOnTop(state.pinned, 'floating'); return state.pinned; },
  };
  const onHide = e => { if (fromUs(e)) hide(); };
  for (const [ch, fn] of Object.entries(handlers)) ipcMain.handle(ch, (e, p) => (fromUs(e) ? fn(e, p) : {}));
  ipcMain.on('tutor:hide', onHide);

  return {
    open, hide,
    visible,
    focused: () => visible() && win.isFocused(),
    bounds: () => (visible() ? win.getBounds() : null),
    window: () => (alive() ? win : null),
    /** Stop listening and streaming, and take the window down. The lesson itself is saved. */
    quiet() { send('tutor:quiet'); hide(); },
    destroy() {
      destroyed = true;
      clearTimeout(saveTimer); clearTimeout(retryTimer);
      for (const ch of Object.keys(handlers)) ipcMain.removeHandler(ch);
      ipcMain.removeListener('tutor:hide', onHide);
      if (alive()) win.destroy();
      win = null;
    },
  };
}

module.exports = { createTutor };
