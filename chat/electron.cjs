'use strict';
/**
 * NEXT — Electron main process
 *
 * Two window kinds:
 *   Panel — a small frameless, resizable, always-on-top-by-default widget that
 *           lives behind a menu-bar tray icon. This is the primary way to run NEXT:
 *           no Dock icon, summon/dismiss from anywhere with a global hotkey or a
 *           click on the menu-bar glyph. Size and position are remembered.
 *   Full  — the original full-size window (native traffic lights), reachable from
 *           the tray menu for when you want the whole HUD, not just the widget.
 *
 * In production: loads http://localhost:8000 (FastAPI serves the built frontend).
 * In dev:        loads http://localhost:5175 (Vite dev server; backend proxied).
 * The backend must already be running before Electron launches.
 */

const { app, BrowserWindow, Tray, Menu, screen, shell, nativeTheme, nativeImage, ipcMain, globalShortcut } = require('electron');
const path = require('path');
const fs   = require('fs');

const IS_DEV     = process.env.NODE_ENV === 'development';
const BACKEND    = IS_DEV ? 'http://localhost:5175' : 'http://localhost:8000';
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

let tray        = null;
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
  const trayB   = tray ? tray.getBounds() : null;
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
  panelWin.on('close', e => { e.preventDefault(); hidePanel(); });   // ⌘W etc. — route through the safe hide

  // The desktop HUD, not the phone-style chat app — this IS the "pc version".
  panelWin.loadURL(`${BACKEND}/hud/?widget=1`);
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
  } else {
    panelWin.hide();
  }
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

// ── Tray ───────────────────────────────────────────────────────────────────

function trayIconPath() {
  // Packaged app: resources/build/iconTemplate.png ; dev: ./build/iconTemplate.png
  const packaged = path.join(process.resourcesPath || '', 'build', 'iconTemplate.png');
  return app.isPackaged && fs.existsSync(packaged) ? packaged : path.join(__dirname, 'build', 'iconTemplate.png');
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Show NEXT', accelerator: HOTKEY, click: showPanel },
    { label: 'Hide', click: hidePanel },
    { type: 'separator' },
    {
      label: 'Keep on Top', type: 'checkbox', checked: state.alwaysOnTop,
      click: item => { state = saveState({ alwaysOnTop: item.checked }); panelWin?.setAlwaysOnTop(item.checked, 'floating'); },
    },
    {
      label: 'Open at Login', type: 'checkbox', checked: state.launchAtLogin,
      click: item => { state = saveState({ launchAtLogin: item.checked }); try { app.setLoginItemSettings({ openAtLogin: item.checked }); } catch { /* unsigned dev build — unavailable until packaged */ } },
    },
    { type: 'separator' },
    { label: 'Open Full Window', click: createFullWindow },
    { type: 'separator' },
    { label: 'Quit NEXT', click: () => app.quit() },
  ]);
}

function createTray() {
  const img = nativeImage.createFromPath(trayIconPath());
  tray = new Tray(img);
  tray.setToolTip(`NEXT — ${HOTKEY.replace('Command', '⌘').replace('Shift', '⇧')} to summon`);
  tray.setContextMenu(buildTrayMenu());
  // Left-click toggles the panel; right-click (contextmenu) shows the menu above.
  tray.on('click', () => {
    togglePanel();
    if (process.platform !== 'darwin') tray.setContextMenu(buildTrayMenu());
  });
}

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
  tray?.setContextMenu(buildTrayMenu());
  return next;
});

// ── Lifecycle ────────────────────────────────────────────────────────────

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', showPanel);

  app.whenReady().then(() => {
    if (process.platform === 'darwin') app.dock.hide();   // menu-bar-only: no Dock icon
    createTray();
    try { app.setLoginItemSettings({ openAtLogin: state.launchAtLogin }); } catch { /* unsigned dev build — unavailable until packaged */ }
    globalShortcut.register(HOTKEY, togglePanel);
    showPanel();   // land visible on first launch so the app doesn't feel like it silently vanished
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { /* menu-bar app: stay resident when panel/full window close */ });
  // Reopening from Finder/Spotlight/Launchpad while already running is handled entirely
  // by 'second-instance' above (unambiguous — it only fires for that exact case). Clicking
  // the tray icon ALSO fires macOS's 'activate' event (sometimes before its own 'click'
  // event, sometimes after — no reliable ordering), which kept fighting togglePanel()'s
  // open/close decision no matter how this was guarded by timing. So 'activate' no longer
  // drives visibility at all — it only creates the panel on the rare chance it doesn't
  // exist yet, which by the time anything can click the tray it always already does.
  app.on('activate', () => { if (!panelWin) showPanel(); });
}
