'use strict';
/**
 * Stealth mode: the single source of truth, plus everything that can flip it from the
 * desktop (hotkey, menu bar, renderer IPC) and the sync with the backend for typed and
 * spoken commands. See docs/notch-stealth-contract.md §4 and §7.
 *
 * Stealth only changes what onlookers can see. It hides nothing from the system.
 */
const { app, ipcMain } = require('electron');
const { createSettings }  = require('./settings.cjs');
const { createSync }      = require('./sync.cjs');
const { createShortcuts } = require('./shortcuts.cjs');
const { createTray }      = require('./tray.cjs');

function createStealth({
  userDataPath, backendUrl, iconDir, broadcast = () => {},
  onSummon = () => {}, onQuickHide = () => {}, onOpenHud = () => {}, onStop = () => {},
  onExplain = () => {}, onTutor = () => {}, onToggleHover = () => {}, getHover = () => false,
  getExtraMenuItems = () => [],
}) {
  const settings  = createSettings(userDataPath);
  const shortcuts = createShortcuts();
  const changeCbs   = new Set();
  const settingsCbs = new Set();
  let started = false;

  const get = () => ({ stealth: settings.get().stealth, handsFree: settings.get().handsFree });

  const sync = createSync({
    backendUrl,
    getStealth: () => settings.get().stealth,
    onRemote:   value => set(value, 'backend'),
    log: m => console.warn(m),
  });

  const tray = createTray({
    iconDir,
    getModel: () => {
      const s = settings.get();
      return {
        ...get(),
        hotkeys: { stealth: s.hotkeyStealth, summon: s.hotkeySummon, quickHide: s.hotkeyQuickHide, listen: s.hotkeyListen, explain: s.hotkeyExplain, tutor: s.hotkeyTutor, stop: s.hotkeyStop },
        hover: getHover(),
        failed: shortcuts.failed(),
        extras: getExtraMenuItems() || [],
      };
    },
    actions: {
      toggleStealth:   () => set('toggle', 'tray'),
      toggleHandsFree: () => setHandsFree(!settings.get().handsFree),
      quickHide: () => onQuickHide(),
      summon:    () => onSummon(),
      openHud:   () => onOpenHud(),
      explain:     () => onExplain(),
      tutor:       () => onTutor(),
      toggleHover: () => onToggleHover(),
      stop:      () => onStop(),
      quit:      () => app.quit(),
    },
  });

  function refreshMenu() { if (started) tray.refresh(); }

  function announce(source) {
    const payload = { stealth: settings.get().stealth, source };
    refreshMenu();
    broadcast('mode:changed', payload);
    for (const cb of changeCbs) cb(payload);
  }

  function set(value, source = 'renderer') {
    const before = settings.get().stealth;
    const next = value === 'toggle' ? !before : value;
    if (typeof next === 'boolean' && next !== before) {
      settings.update({ stealth: next });
      announce(source);
      if (source !== 'backend') sync.push();
    }
    return { stealth: settings.get().stealth };
  }

  function setHandsFree(on) {
    settings.update({ handsFree: on });
    refreshMenu();
    broadcast('settings:changed', { handsFree: on });
    for (const cb of settingsCbs) cb({ handsFree: on });
  }

  return {
    start() {
      if (started) return;
      started = true;
      ipcMain.handle('mode:get', get);
      ipcMain.handle('mode:set', (_e, payload) => set(payload?.stealth, 'renderer'));
      const s = settings.get();
      shortcuts.register([
        { label: 'Stop Everything', accelerator: s.hotkeyStop, run: () => onStop() },
        { label: 'Stealth',    accelerator: s.hotkeyStealth,   run: () => set('toggle', 'hotkey') },
        { label: 'Ask NEXT',   accelerator: s.hotkeySummon,    run: () => onSummon() },
        { label: 'Always Listening', accelerator: s.hotkeyListen, run: () => setHandsFree(!settings.get().handsFree) },
        { label: 'Explain',    accelerator: s.hotkeyExplain,   run: () => onExplain() },
        { label: 'Tutor',      accelerator: s.hotkeyTutor,     run: () => onTutor() },
        { label: 'Quick Hide', accelerator: s.hotkeyQuickHide, run: () => onQuickHide() },
      ]);
      announce('startup');
      sync.start();
    },
    destroy() {
      if (!started) return;
      started = false;
      sync.stop();
      shortcuts.unregister();
      ipcMain.removeHandler('mode:get');
      ipcMain.removeHandler('mode:set');
      tray.destroy();
      changeCbs.clear();
      settingsCbs.clear();
    },
    get,
    set,
    onChange(cb)   { changeCbs.add(cb);   return () => changeCbs.delete(cb); },
    onSettings(cb) { settingsCbs.add(cb); return () => settingsCbs.delete(cb); },
    refreshMenu,
    tray: () => tray.tray(),
    menu: () => tray.menu(),
  };
}

module.exports = { createStealth };
