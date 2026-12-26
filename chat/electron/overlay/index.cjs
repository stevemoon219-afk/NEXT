'use strict';
/**
 * Bubble windows: one transparent window per display, drawn by overlay.html from the app
 * bundle. Items come from the backend (GET /api/overlay, long-polled). The windows never take
 * keyboard focus, and clicks pass through except while the pointer is over a bubble.
 */
const { BrowserWindow, globalShortcut, ipcMain, screen, shell } = require('electron');

const DISPLAY_EVENTS = ['display-added', 'display-removed', 'display-metrics-changed'];
const RETRY_MS = 3000;
const DOUBLE_MS = 500;                        // the hotkey twice within this: draw a box
const REGION_MS = 20000;                      // the box tool never stays open longer than this
const HIDDEN_KINDS = new Set(['capture', 'look', 'tutor', 'recipes', 'theses']);
// Plain keys are taken only while a tour or the box tool is open.
const KEYS = {
  teach: { 'Control+Option+Up': 'deeper', 'Control+Option+Down': 'simpler', 'Control+Option+Escape': 'close' },
  tour:  { Right: 'next', Left: 'back', Escape: 'close' },
};
const HIDE_PAINT_MS = 40;                     // two frames: enough for the hidden bubbles to leave the screen
const SHOWN_IN_STEALTH = new Set(['lock']);   // docs/overlay-spec.md section 5
// The backend only takes approvals from the app, which it knows by its user agent.
const HEADERS = { 'Content-Type': 'application/json', 'User-Agent': `NEXT Electron/${process.versions.electron}` };

function createOverlay({ backendUrl, pageFile, preloadPath, getMode = () => ({}), log = console.warn,
  onTutor = () => {}, getTutor = () => null, onLooking = () => {}, onTour = () => {}, onSpeak = () => {}, onNotice = () => {}, onLocks = () => {}, onRecipes = () => {}, onTheses = () => {} }) {
  const wins = new Map();                     // display id -> { win, ready, crashed }
  const placed = new Map();                   // item id -> display id, for items that don't name one
  let data = { version: -1, state: {} };
  let region = null, regionTimer = null, lastPress = 0;   // region: display id while Steve draws a box
  let keysFor = null, keys = [], looking = false, touring = false, spoken = '', opened = null, page = null, thesisPage = null;
  let stopped = false, paused = false, abort = null, wake = null;
  let typing = null;                          // the bubble window that has the keyboard, for typing a site's name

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
    const visible = items.filter(i => !HIDDEN_KINDS.has(i.kind) && (!stealth || i.asked || SHOWN_IN_STEALTH.has(i.kind)));
    follow(items, visible, stealth);
    onLocks(items.filter(i => i.kind === 'lock'));
    if (typing && !items.some(i => i.kind === 'lock' && i.body.bubble)) endTyping();
    const tail = tutorTail(data.state?.tutor);
    const recipes = data.state?.recipes;        // the backend asks for the Recipes page: once per request
    if (recipes && recipes.open !== page) { page = recipes.open; onRecipes(recipes.recipe); }
    const theses = data.state?.theses;
    if (theses && theses.open !== thesisPage) { thesisPage = theses.open; onTheses(theses.thesis); }
    for (const id of placed.keys()) if (!data.state[id]) placed.delete(id);
    for (const [id, e] of wins) {
      if (!alive(e) || !e.ready) continue;
      const drawing = region === id;
      const mine = visible.filter(i => displayFor(i) === id && !(i.kind === 'lock' && !i.body.bubble) && !(region && (i.kind === 'teach' || i.kind === 'tour')));
      const area = screen.getAllDisplays().find(d => d.id === id);
      e.win.webContents.send('overlay:items', {
        items: mine, region: drawing, tail: tail?.display === id ? tail : null,
        area: area ? [area.workArea.x - area.bounds.x, area.workArea.y - area.bounds.y, area.workArea.width, area.workArea.height] : undefined,
        origin: area ? { x: area.bounds.x, y: area.bounds.y } : { x: 0, y: 0 },
        inset: area ? { top: area.workArea.y - area.bounds.y, right: area.bounds.x + area.bounds.width - area.workArea.x - area.workArea.width } : { top: 0, right: 0 },
      });
      if ((mine.length || drawing || tail?.display === id) && !capturing.length) { if (!e.win.isVisible()) e.win.showInactive(); } else hide(e);
    }
    for (const c of capturing) setTimeout(() => post('/api/overlay/event', { id: c.id, type: 'hidden' }).catch(() => {}), HIDE_PAINT_MS);
  }
  /** The tutor is its own window (electron/tutor). Here: open it when asked, and draw its tail to the target. */
  function tutorTail(item) {
    if (!item) return null;
    if (item.open !== opened) { opened = item.open; onTutor({ lesson: item.lesson || undefined, frame: item.target?.frame }); }
    const b = getTutor(), t = item.target?.frame;
    if (!b || !t) return null;
    const near = screen.getDisplayNearestPoint({ x: Math.round(t[0] + t[2] / 2), y: Math.round(t[1] + t[3] / 2) });
    return { display: near.id, target: t, box: [b.x, b.y, b.width, b.height] };
  }
  /** Tell the rest of the app what the bubbles need: the eye, tour words, speech, keys. */
  function follow(items, visible, stealth) {
    const look = items.some(i => i.kind === 'look');
    if (look !== looking) onLooking(looking = look);
    const item = visible.find(i => i.kind === 'tour') || visible.find(i => i.kind === 'teach');
    const tour = item?.kind === 'tour' && item.body.total > 0;
    if (tour !== touring) onTour(touring = tour);
    const b = item?.body, line = b?.speak && !b.streaming ? `${item.id}:${b.level}:${b.text}` : '';
    if (line && line !== spoken && !stealth) onSpeak(b.text);
    if (line) spoken = line;
    setKeys(region ? 'region' : tour ? 'tour' : item ? 'teach' : null);
  }
  function setKeys(kind) {
    if (kind === keysFor) return;
    for (const k of keys) globalShortcut.unregister(k);
    keysFor = kind; keys = [];
    const map = kind === 'region' ? { Escape: endRegion } : Object.fromEntries(
      Object.entries(KEYS[kind] || {}).map(([k, action]) => [k, () => press(action)]));
    for (const [k, run] of Object.entries(map)) {
      try { if (globalShortcut.register(k, run)) keys.push(k); } catch { /* another app has it: the buttons still work */ }
    }
  }
  function press(action) {
    const item = Object.values(data.state).find(i => i.kind === keysFor);
    if (item?.actions.includes(action)) event({ id: item.id, type: 'action', action });
  }
  const event = body => post('/api/overlay/event', body).catch(() => {});

  // ── Explaining on request ────────────────────────────────────────────────
  /** Once: the selection, or what's under the pointer. Twice quickly: draw a box around it. */
  function explain() {
    if (paused) return;
    const now = Date.now(), twice = now - lastPress < DOUBLE_MS, p = screen.getCursorScreenPoint();
    lastPress = twice ? 0 : now;
    if (region) { endRegion(); return; }
    if (twice) { startRegion(screen.getDisplayNearestPoint(p).id); return; }
    ask({ mode: 'selection', x: p.x, y: p.y });
  }
  const ask = body => post('/api/explain', body).catch(e => onNotice(e.name === 'TypeError' || e.name === 'TimeoutError' ? "NEXT's backend isn't running." : e.message));
  function startRegion(id) {
    const e = wins.get(id);
    if (!alive(e) || !e.ready) return;
    region = id;
    clearTimeout(regionTimer);
    regionTimer = setTimeout(endRegion, REGION_MS);
    paint();
    e.win.setIgnoreMouseEvents(false);        // the page is visibly dimmed while it takes the mouse
  }
  function endRegion() {
    clearTimeout(regionTimer);
    const e = wins.get(region);
    region = null;
    if (alive(e)) e.win.setIgnoreMouseEvents(true, { forward: true });
    paint();
  }

  /** Bubble windows never take the keyboard, except here: Steve has to type the site's name to open a lock. */
  function startTyping(e) { typing = e; e.win.setFocusable(true); e.win.focus(); }
  function endTyping() {
    const e = typing;
    typing = null;
    if (alive(e)) { e.win.blur(); e.win.setFocusable(false); }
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
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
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
    if (region) endRegion();
    placed.clear();
    for (const e of wins.values()) hide(e);
    paint();
  }

  // ── The page ─────────────────────────────────────────────────────────────
  const on = {
    'overlay:interactive': (e, p) => {
      const w = entryOf(e.sender);
      if (w && !(region && wins.get(region) === w)) w.win.setIgnoreMouseEvents(!(p?.interactive && w.win.isVisible()), { forward: true });
    },
    'overlay:action': (e, p) => {
      const item = entryOf(e.sender) && data.state[p?.id];
      if (!item || !(item.actions?.includes(p.action) || (item.kind === 'lock' && p.action === 'cancel'))) return;
      if (item.kind === 'teach' || item.kind === 'tour') { event({ id: item.id, type: 'action', action: p.action, choice: p.choice }); return; }
      if (item.kind === 'disagree' && p.action === 'source') {
        if (/^https?:\/\//i.test(item.body.source_url)) shell.openExternal(item.body.source_url);
        return;
      }
      if (item.kind === 'lock' && p.action === 'mistake') { startTyping(entryOf(e.sender)); return; }
      if (item.kind === 'lock' && p.action === 'cancel') { endTyping(); return; }
      if (['disagree', 'warn', 'lock', 'task'].includes(item.kind)) { event({ id: item.id, type: 'action', action: p.action }); return; }
      if (item.kind !== 'approve') return;
      post(`/api/approvals/${encodeURIComponent(item.id)}`, { allow: p.action === 'allow_once' })
        .catch(err => { if (!e.sender.isDestroyed()) e.sender.send('overlay:failed', { id: item.id, error: err.message }); });
    },
    'overlay:painted': (e, p) => { if (entryOf(e.sender) && data.state[p?.id]) event({ id: p.id, type: 'painted' }); },
    'overlay:region': (e, p) => {
      const w = entryOf(e.sender);
      if (!region || wins.get(region) !== w) return;
      endRegion();
      const r = p?.rect, o = w.win.getBounds();
      if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite) || r[2] < 8 || r[3] < 8) return;
      const rect = [r[0] + o.x, r[1] + o.y, r[2], r[3]];
      ask({ mode: 'region', rect, x: rect[0] + r[2] / 2, y: rect[1] + r[3] / 2 });
    },
  };

  return {
    start() {
      for (const [ch, fn] of Object.entries(on)) ipcMain.on(ch, fn);
      ipcMain.handle('overlay:ready', e => { const w = entryOf(e.sender); if (w) { w.ready = true; setImmediate(paint); } });
      // The override of a red bubble. The backend checks the timer, the name and that NEXT isn't typing.
      ipcMain.handle('overlay:override', async (e, p) => {
        const item = entryOf(e.sender) && data.state[p?.id];
        if (item?.kind !== 'lock' || !['start', 'finish', 'trust'].includes(p.step)) return { error: 'That lock is gone.' };
        try { return await post('/api/guard/override', { step: p.step, host: item.body.host, token: p.token, typed: p.typed }); }
        catch (err) { return { error: err.name === 'TypeError' ? 'NEXT isn’t answering.' : err.message }; }
      });
      syncDisplays();
      for (const ev of DISPLAY_EVENTS) screen.on(ev, syncDisplays);
      poll();
    },
    clear, explain,
    refresh: paint,                           // stealth changed, or the tutor window did
    /** Steve moved or closed the tutor: its tail goes. */
    dropTail() { if (data.state.tutor) { delete data.state.tutor; paint(); event({ id: 'tutor', type: 'detached' }); } },
    explaining: () => Object.values(data.state).some(i => i.kind === 'teach'),
    openTutor: () => post('/api/tutor/open', {}),
    /** Emergency stop: down at once, and nothing comes back until resume(). */
    pause()  { paused = true; clear(); try { abort?.abort(); } catch { /* ignore */ } },
    resume() { paused = false; wake?.(); },
    windows: () => [...wins.values()].filter(alive).map(e => e.win),
    destroy() {
      stopped = true;
      clearTimeout(regionTimer);
      setKeys(null);
      wake?.();
      try { abort?.abort(); } catch { /* ignore */ }
      for (const [ch, fn] of Object.entries(on)) ipcMain.removeListener(ch, fn);
      ipcMain.removeHandler('overlay:ready');
      ipcMain.removeHandler('overlay:override');
      for (const ev of DISPLAY_EVENTS) screen.removeListener(ev, syncDisplays);
      for (const e of wins.values()) if (alive(e)) e.win.destroy();
      wins.clear();
    },
  };
}

module.exports = { createOverlay };
