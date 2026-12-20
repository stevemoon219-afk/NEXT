'use strict';
/**
 * Preload — the only bridge between NEXT's web content and the Electron main process.
 * Exposes small, explicit APIs; no raw ipcRenderer leaks.
 *   window.nextDesktop  HUD window
 *   window.nextNotch    notch island
 * Channels: docs/notch-stealth-contract.md §6.
 */
const { contextBridge, ipcRenderer } = require('electron');

// Subscribe to a main → renderer channel; returns an unsubscribe function.
const on = channel => cb => {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};
const send = channel => payload => ipcRenderer.send(channel, payload);

const shared = {
  getMode:       () => ipcRenderer.invoke('mode:get'),
  onMode:        on('mode:changed'),
  getVoiceOwner: () => ipcRenderer.invoke('voice:owner-get'),
  onVoiceOwner:  on('voice:owner'),
  openHud:       () => ipcRenderer.send('hud:open'),
  closeHud:      () => ipcRenderer.send('hud:close'),
};

contextBridge.exposeInMainWorld('nextDesktop', {
  isElectron: true,
  hide:              () => ipcRenderer.send('panel:hide'),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('panel:toggle-pin'),
  openFullWindow:    () => ipcRenderer.send('panel:open-full'),
  minimize:          () => ipcRenderer.send('panel:minimize'),
  toggleMaximize:    () => ipcRenderer.send('panel:toggle-maximize'),
  quit:              () => ipcRenderer.send('panel:quit'),
  ...shared,
  publishState:      send('hud:state'),
  onVisibility:      on('hud:visibility'),
  onQuiet:           on('hud:quiet'),
});

contextBridge.exposeInMainWorld('nextNotch', {
  ...shared,
  setStealth:     v => ipcRenderer.invoke('mode:set', { stealth: v }),
  onSettings:     on('settings:changed'),
  getGeometry:    () => ipcRenderer.invoke('notch:geometry-get'),
  onGeometry:     on('notch:geometry'),
  onSummon:       on('notch:summon'),
  onQuickHide:    on('notch:quick-hide'),
  onHudMirror:    on('hud:mirror'),
  setInteractive: v => ipcRenderer.send('notch:interactive', { interactive: !!v }),
  setFocus:       v => ipcRenderer.send('notch:focusable', { focus: !!v }),
  reportActivity: send('notch:activity'),
});
