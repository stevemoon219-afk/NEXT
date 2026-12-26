'use strict';
/**
 * The Mac shield: a dark pane over a dangerous page, so clicks can't reach it. It covers only the
 * page area, never a whole screen, and sits below bubbles, the menu bar and macOS's own password
 * and permission windows. Items come from the overlay channel: { id, body: { shield: [x, y, w, h] } }.
 *
 * It has its own heartbeat: if the backend misses two in a row, the shield goes and stays away.
 */
const BEAT_MS = 500, ANSWER_MS = 450;

const valid = r => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) && r[2] >= 1 && r[3] >= 1;

/** `open(bounds)` makes the window: { setBounds, destroy }. Electron is passed in, so this runs in plain Node too. */
function createShield({ backendUrl, open, beatMs = BEAT_MS, log = console.warn }) {
  const panes = new Map();                    // item id -> { pane, key }
  let misses = 0, dead = false, timer = null, stopped = false;

  const drop = id => { const p = panes.get(id); panes.delete(id); try { p?.pane.destroy(); } catch { /* already gone */ } };
  const dropAll = () => { for (const id of [...panes.keys()]) drop(id); clearTimeout(timer); timer = null; misses = 0; };

  async function beat() {
    timer = null;
    let ok = false;
    try { ok = (await fetch(`${backendUrl}/api/control/heartbeat`, { signal: AbortSignal.timeout(ANSWER_MS) })).ok; } catch { /* counted below */ }
    if (stopped || !panes.size) return;
    misses = ok ? 0 : misses + 1;
    if (misses >= 2) { log('[shield] no heartbeat: removed'); dropAll(); dead = true; return; }
    timer = setTimeout(beat, beatMs);
  }

  return {
    /** The lock items that should be covered now. */
    update(items) {
      const want = new Map(items.filter(i => valid(i.body?.shield)).map(i => [i.id, i.body.shield]));
      for (const id of [...panes.keys()]) if (!want.has(id)) drop(id);
      if (!want.size) { dropAll(); dead = false; return; }
      if (stopped || dead) return;
      for (const [id, r] of want) {
        const bounds = { x: Math.round(r[0]), y: Math.round(r[1]), width: Math.round(r[2]), height: Math.round(r[3]) };
        const key = JSON.stringify(bounds), now = panes.get(id);
        if (!now) panes.set(id, { pane: open(bounds), key });
        else if (now.key !== key) { now.pane.setBounds(bounds); now.key = key; }
      }
      if (!timer) timer = setTimeout(beat, beatMs);
    },
    clear: dropAll,
    count: () => panes.size,
    destroy() { stopped = true; dropAll(); },
  };
}

/** One pane. No page is loaded: a plain dark window is enough, and it is there at once. */
function openPane(bounds) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({
    ...bounds, title: 'NEXT', type: 'panel', frame: false, show: false, focusable: false, hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, closable: true, fullscreenable: false,
    skipTaskbar: true, enableLargerThanScreen: true, backgroundColor: '#14060a', opacity: 0.72, roundedCorners: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setAlwaysOnTop(true, 'floating');       // macOS password windows are above this
  win.setVisibleOnAllWorkspaces(false);
  win.showInactive();
  return { setBounds: b => { if (!win.isDestroyed()) win.setBounds(b); }, destroy: () => { if (!win.isDestroyed()) win.destroy(); }, win };
}

module.exports = { createShield, openPane };
