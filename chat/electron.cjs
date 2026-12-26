'use strict';
/**
 * NEXT — Electron main process
 *
 * Windows:
 *   Island — sits at the MacBook notch; talk or type to NEXT from anywhere (electron/notch).
 *   Panel  — the desktop HUD. Opens only when asked for: "Open NEXT" in the menu-bar menu,
 *            the global hotkey, or the typed/spoken command. Never at launch or on a tray click.
 *   Full   — the original full-size window, reachable from the tray menu.
 *   Overlay — bubbles that ask Steve before NEXT acts, and the emergency stop (electron/overlay).
 *   Tutor  — the large teaching bubble (electron/tutor).
 *   Cursors — click-through overlay drawing each working agent's arrow (electron/cursors).
 *
 * Menu-bar icon, stealth mode and global shortcuts live in electron/stealth.
 * The HUD loads from http://localhost:8000 (FastAPI); the island ships inside the app, so it
 * still appears when the backend is down. Contract: docs/notch-stealth-contract.md
 */

const { app, BrowserWindow, screen, shell, nativeTheme, ipcMain, globalShortcut } = require('electron');
const path = require('path');
const fs   = require('fs');
const { createNotch }   = require('./electron/notch/index.cjs');
const { createStealth } = require('./electron/stealth/index.cjs');
const { createCursors } = require('./electron/cursors/index.cjs');
const { createOverlay }   = require('./electron/overlay/index.cjs');
const { createTutor }     = require('./electron/tutor/index.cjs');
const { createShield, openPane } = require('./electron/shield/index.cjs');
const { createEmergency } = require('./electron/overlay/emergency.cjs');

const IS_DEV     = process.env.NODE_ENV === 'development';
const BACKEND    = IS_DEV ? 'http://localhost:5175' : 'http://localhost:8000';
const API        = 'http://localhost:8000';   // never through the dev server: the stop must not depend on it
const HUD_URL    = `${BACKEND}/hud/?widget=1`;
const HOTKEY     = process.env.NEXT_HOTKEY || 'Command+Shift+N';
const STATE_FILE = path.join(app.getPath('userData'), 'panel-state.json');

const DEFAULT_STATE = { width: 900, height: 680, x: null, y: null, alwaysOnTop: true, launchAtLogin: false };

nativeTheme.themeSource = 'dark';

function loadState() {
  try { return { ...DEFAULT_STATE, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; }
  catch { return { ...DEFAULT_STATE }; }
}
function saveState(patch) {
  const next = { ...loadState(), ...patch };
  try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(next)); } catch { /* best effort */ }
  return next;
}

let notch       = null;
let stealth     = null;
let cursors     = null;   // agent cursors drawn while NEXT controls the Mac
let overlay     = null;   // bubbles
let tutor       = null;   // large tutor bubble
let shield      = null;   // the pane over a dangerous page
let emergency   = null;   // stop hotkey and heartbeat
let quitting    = false;   // lets the panel really close on Quit instead of just hiding
let panelWin     = null;
let fullWin      = null;
let state        = loadState();
let preMaxBounds  = null;   // bounds to restore when un-maximizing the panel

// ── Panel (menu-bar widget) ───────────────────────────────────────────────

function panelBounds() {
  // First launch: appear centered under the tray icon, like Spotlight / Notification Center.
  const { width, height } = state;
  if (state.x != null && state.y != null) return { x: state.x, y: state.y, width, height };
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const trayB   = stealth?.tray()?.getBounds();
  const x = trayB ? Math.round(trayB.x + trayB.width / 2 - width / 2) : Math.round(display.workArea.x + display.workArea.width - width - 24);
  const y = display.workArea.y + 8;
  return { x, y, width, height };
}

function createPanel() {
  if (panelWin) return panelWin;
  const b = panelBounds();
  panelWin = new BrowserWindow({
    ...b,
    minWidth: 420, minHeight: 480,
    show: false,
    frame: false,
    resizable: true,
    movable: true,
    fullscreenable: false,
    alwaysOnTop: state.alwaysOnTop,
    skipTaskbar: true,
    backgroundColor: '#04060f',
    roundedCorners: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  if (state.alwaysOnTop) panelWin.setAlwaysOnTop(true, 'floating');
  panelWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  panelWin.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith('http://localhost')) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });

  const persist = () => { const nb = panelWin.getBounds(); state = saveState({ x: nb.x, y: nb.y, width: nb.width, height: nb.height }); };
  let persistTimer;
  const debouncedPersist = () => { clearTimeout(persistTimer); persistTimer = setTimeout(persist, 400); };
  panelWin.on('resize', debouncedPersist);
  panelWin.on('move', debouncedPersist);
  panelWin.on('close', e => { if (!quitting) { e.preventDefault(); hidePanel(); } });   // ⌘W etc. — route through the safe hide

  panelWin.on('show', onPanelVisibility);
  panelWin.on('hide', onPanelVisibility);
  // Backend not up yet (or restarting): keep trying instead of leaving a blank window.
  panelWin.webContents.on('did-fail-load', (_e, code, _d, _u, isMainFrame) => {
    if (isMainFrame && code !== -3) setTimeout(() => panelWin?.loadURL(HUD_URL), 3000);
  });

  // A crashed page can't say it stopped talking: clear the island and reload.
  panelWin.webContents.on('render-process-gone', () => {
    mirrorHud(null);
    if (!quitting) setTimeout(() => panelWin?.loadURL(HUD_URL), 1000);
  });

  // The desktop HUD, not the phone-style chat app — this IS the "pc version".
  panelWin.loadURL(HUD_URL);
  return panelWin;
}

function showPanel() {
  const win = createPanel();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function hidePanel() {
  if (!panelWin) return;
  // Hiding mid-fullscreen-transition (or while the window owns its own Space) leaves it in a
  // broken state that show()/focus() can't recover from — leave fullscreen first, then hide.
  if (panelWin.isFullScreen()) {
    panelWin.once('leave-full-screen', () => panelWin?.hide());
    panelWin.setFullScreen(false);
    return;
  }
  panelWin.hide();
  if (!notch?.window()?.isFocused()) yieldFocus();
}
// With no window left to type in, macOS still keeps us frontmost and keystrokes go nowhere.
// Hiding the app hands focus back to the previous one; show() then restores the island
// without activating us.
let appActive = false;
app.on('did-become-active', () => { appActive = true; });
app.on('did-resign-active', () => { appActive = false; });
function yieldFocus() {
  if (appActive && !isPanelShown() && !fullWin?.isVisible() && !tutor?.focused()) { app.hide(); app.show(); }
}
// isVisible() stays true for a minimized window even though nothing is on screen — treat
// "minimized" the same as "hidden" so the tray/hotkey toggle always does the visible thing.
function isPanelShown() { return !!panelWin && panelWin.isVisible() && !panelWin.isMinimized(); }
function togglePanel() { isPanelShown() ? hidePanel() : showPanel(); }

// ── Full window (unchanged from the original wrapper) ────────────────────

function createFullWindow() {
  if (fullWin) { fullWin.show(); fullWin.focus(); return fullWin; }
  fullWin = new BrowserWindow({
    width: 900, height: 780, minWidth: 380, minHeight: 580,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0a0a0f',
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  fullWin.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith('http://localhost')) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
  fullWin.on('closed', () => { fullWin = null; });
  fullWin.loadURL(BACKEND);
  return fullWin;
}

// ── Stealth, island and HUD working together ──────────────────────────────

function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
}
function toPanel(channel, payload) { if (panelWin) panelWin.webContents.send(channel, payload); }

// Only one window may hold the microphone.
let voiceOwner = 'notch', tutorMic = false;   // tutorMic: Steve pressed the tutor's microphone
function updateVoiceOwner() {
  const owner = tutorMic && !notch?.isActive() ? 'tutor' : isPanelShown() && !notch?.isActive() ? 'hud' : 'notch';
  if (owner === voiceOwner) return;
  voiceOwner = owner;
  broadcast('voice:owner', { owner });
}
function setTutorMic(on) { tutorMic = on; updateVoiceOwner(); return voiceOwner; }
function onPanelVisibility() {
  toPanel('hud:visibility', { visible: isPanelShown() });
  updateVoiceOwner();
}

// The island shows what the HUD is doing, including a reply it finishes after being hidden.
let mirroring = false;
function mirrorHud(s) {
  const live = !!s && s.state !== 'idle' && !notch?.isActive();
  if (live) notch?.send('hud:mirror', s);
  else if (mirroring) notch?.send('hud:mirror', null);
  mirroring = live;
}

function quickHide() {
  toPanel('hud:quiet');
  tutor?.quiet();
  hidePanel();
  notch?.quickHide();
}

// Emergency stop: everything NEXT draws goes first, in this tick; then the backend is told.
const STOP_TEXT = {
  stopped: 'Everything stopped.',
  ended:   'Everything stopped. The backend was frozen, so it was closed. Start NEXT again to go on.',
  gone:    "Everything stopped. NEXT's backend isn't running.",
  failed:  "The backend would not close. Quit it in Activity Monitor (Python, uvicorn).",
};
function hideEverything() {
  shield?.clear();
  overlay?.pause();
  cursors?.pause();
  tutor?.quiet();
  toPanel('hud:quiet');
}
function reportStop(how) {
  overlay?.resume();
  cursors?.resume();
  notch?.send('notch:notice', { text: STOP_TEXT[how] });
}

// Hover teaching is a backend setting: the menu shows what the heartbeat reports.
let hover = false;
function setHover(on) { if (on !== hover) { hover = on; stealth?.refreshMenu(); } }
async function toggleHover() {
  const on = !hover;
  try {
    const r = await fetch(`${API}/config`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hover_teaching: on }), signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    setHover(on);
  } catch { notch?.send('notch:notice', { text: "NEXT's backend isn't running." }); stealth?.refreshMenu(); }
}

// What the Guardian can't do right now. The backend knows: is the Chrome extension calling, is there a threat list key?
let guardOff = '';
function setGuard(g) {
  const off = !g?.on ? '' : [!g.web && 'Web protection off (NEXT Guard isn’t running in Chrome)', !g.threats && 'Threat list off (no Safe Browsing key)'].filter(Boolean).join('|');
  if (off !== guardOff) { guardOff = off; stealth?.refreshMenu(); }
}

function extraMenuItems() {
  return [
    ...guardOff.split('|').filter(Boolean).map(label => ({ label, enabled: false })),
    {
      label: 'Keep on Top', type: 'checkbox', checked: state.alwaysOnTop,
      click: item => { state = saveState({ alwaysOnTop: item.checked }); panelWin?.setAlwaysOnTop(item.checked, 'floating'); },
    },
    {
      label: 'Open at Login', type: 'checkbox', checked: state.launchAtLogin,
      click: item => { state = saveState({ launchAtLogin: item.checked }); try { app.setLoginItemSettings({ openAtLogin: item.checked }); } catch { /* unsigned dev build — unavailable until packaged */ } },
    },
    { label: 'Recipes…', click: () => showRecipes() },
    { label: 'Theses…', click: () => showTheses() },
    { label: 'Open Full Window', click: createFullWindow },
  ];
}

// The hotkey: closes the tutor when Steve is in it; otherwise opens it, on the open bubble's subject if there is one.
function toggleTutor() {
  if (tutor.focused()) { tutor.hide(); return; }
  if (!overlay.explaining()) { tutor.open(); return; }
  overlay.openTutor().catch(() => tutor.open());
}

ipcMain.on('tutor:open-topic', (_e, p) => {
  if (typeof p?.topic === 'string' && p.topic.trim()) tutor?.open({ topic: p.topic.trim().slice(0, 2000) });
});
/** Open the window on its Recipes or Theses page, at one of them if there is an ID. The page fetches this when it's ready. */
let wanted = null;
function showPage(what) {
  wanted = what;
  showPanel();
  toPanel('hud:show');
}
const showRecipes = (recipe = '') => showPage({ page: 'recipes', recipe });
const showTheses  = (thesis = '') => showPage({ page: 'theses', thesis });
ipcMain.handle('hud:wanted', () => { const w = wanted; wanted = null; return w; });
ipcMain.on('hud:open', showPanel);
ipcMain.on('hud:close', hidePanel);
ipcMain.on('hud:state', (_e, s) => mirrorHud(s));
ipcMain.handle('voice:owner-get', () => ({ owner: voiceOwner }));

// ── IPC from the widget's drag-bar buttons ────────────────────────────────

ipcMain.on('panel:hide', hidePanel);
ipcMain.on('panel:open-full', createFullWindow);
ipcMain.on('panel:quit', () => app.quit());
ipcMain.on('panel:minimize', hidePanel);   // "minimize" == hide: see note above
ipcMain.on('panel:toggle-maximize', () => {
  if (!panelWin) return;
  if (preMaxBounds) {
    panelWin.setBounds(preMaxBounds);
    preMaxBounds = null;
  } else {
    preMaxBounds = panelWin.getBounds();
    const { workArea } = screen.getDisplayMatching(preMaxBounds);
    panelWin.setBounds(workArea);
  }
});
ipcMain.handle('panel:toggle-pin', () => {
  const next = !state.alwaysOnTop;
  state = saveState({ alwaysOnTop: next });
  panelWin?.setAlwaysOnTop(next, 'floating');
  stealth?.refreshMenu();
  return next;
});

// ── Lifecycle ────────────────────────────────────────────────────────────

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Opened again from Finder/Spotlight. macOS sends 'activate' to the running app;
  // 'second-instance' only comes from launching the binary directly.
  app.on('activate', () => notch?.summon());
  app.on('second-instance', () => notch?.summon());

  app.whenReady().then(() => {
    if (process.platform === 'darwin') app.dock.hide();   // menu-bar-only: no Dock icon

    stealth = createStealth({
      userDataPath: app.getPath('userData'),
      backendUrl: BACKEND,
      iconDir: app.isPackaged ? path.join(process.resourcesPath, 'build') : path.join(__dirname, 'build'),
      broadcast,
      onSummon: () => notch.summon(),
      onQuickHide: quickHide,
      onOpenHud: showPanel,
      onStop: () => emergency?.stop(),
      onExplain: () => overlay?.explain(),
      onTutor: toggleTutor,
      onToggleHover: toggleHover,
      getHover: () => hover,
      getExtraMenuItems: extraMenuItems,
    });
    notch = createNotch({
      backendUrl: BACKEND,
      pageFile: IS_DEV ? undefined : path.join(__dirname, 'dist', 'notch.html'),
      preloadPath: path.join(__dirname, 'preload.cjs'),
      getMode: () => stealth.get(),
      onFocusReleased: yieldFocus,
    });

    stealth.onChange(({ stealth: on }) => {
      notch.setStealth(on);
      overlay?.refresh();
      if (on) { hidePanel(); tutor?.quiet(); }
    });
    let wasActive = false;
    notch.onActivity(({ active }) => {
      if (active && !wasActive) { toPanel('hud:quiet'); mirrorHud(null); }
      wasActive = active;
      updateVoiceOwner();
    });

    stealth.start();
    notch.start();
    cursors = createCursors({ backendUrl: BACKEND });
    cursors.start();
    tutor = createTutor({
      backendUrl: BACKEND,
      pageFile: path.join(__dirname, 'dist', 'tutor.html'),
      preloadPath: path.join(__dirname, 'preload.cjs'),
      userDataPath: app.getPath('userData'),
      onMic: setTutorMic,
      onChange: () => overlay?.refresh(),
      onDetached: () => overlay?.dropTail(),
      onHidden: () => { if (!notch?.window()?.isFocused()) yieldFocus(); },
    });
    shield = createShield({ backendUrl: API, open: openPane });
    overlay = createOverlay({
      onLocks: items => shield.update(items),
      backendUrl: API,
      pageFile: path.join(__dirname, 'dist', 'overlay.html'),
      preloadPath: path.join(__dirname, 'preload.cjs'),
      getMode: () => stealth.get(),
      onTutor: what => tutor.open(what),
      onRecipes: showRecipes,
      onTheses: showTheses,
      getTutor: () => tutor.bounds(),
      onLooking: on => notch.send('notch:looking', { on }),
      onTour: on => notch.send('notch:tour', { on }),
      onSpeak: text => notch.send('notch:say', { text }),
      onNotice: text => notch.send('notch:notice', { text }),
    });
    overlay.start();
    emergency = createEmergency({
      backendUrl: API, onHide: hideEverything, onReport: reportStop,
      onLost: () => { overlay.clear(); setGuard(null); },
      onBeat: b => { setHover(!!b.hover); setGuard(b.guard); },
    });
    emergency.start();
    try { app.setLoginItemSettings({ openAtLogin: state.launchAtLogin }); } catch { /* unsigned dev build — unavailable until packaged */ }
    if (!globalShortcut.register(HOTKEY, togglePanel)) console.warn(`[NEXT] hotkey ${HOTKEY} is taken`);
  });

  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { stealth?.destroy(); notch?.destroy(); cursors?.destroy(); overlay?.destroy(); shield?.destroy(); tutor?.destroy(); emergency?.destroy(); globalShortcut.unregisterAll(); });
  app.on('window-all-closed', () => { /* menu-bar app: stay resident when panel/full window close */ });
}
