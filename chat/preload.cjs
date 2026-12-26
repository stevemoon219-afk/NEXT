'use strict';
/**
 * Preload — the only bridge between NEXT's web content and the Electron main process.
 * Exposes small, explicit APIs; no raw ipcRenderer leaks.
 *   window.nextDesktop  HUD window
 *   window.nextNotch    notch island
 *   window.nextOverlay  bubbles
 *   window.nextTutor    tutor window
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
  setStealth:    v => ipcRenderer.invoke('mode:set', { stealth: v }),
  onMode:        on('mode:changed'),
  getVoiceOwner: () => ipcRenderer.invoke('voice:owner-get'),
  onVoiceOwner:  on('voice:owner'),
  openHud:       () => ipcRenderer.send('hud:open'),
  closeHud:      () => ipcRenderer.send('hud:close'),
  openTutor:     send('tutor:open-topic'),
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
  onShow:            on('hud:show'),
  getWanted:         () => ipcRenderer.invoke('hud:wanted'),
});

contextBridge.exposeInMainWorld('nextNotch', {
  ...shared,
  onSettings:     on('settings:changed'),
  getGeometry:    () => ipcRenderer.invoke('notch:geometry-get'),
  onGeometry:     on('notch:geometry'),
  onSummon:       on('notch:summon'),
  onQuickHide:    on('notch:quick-hide'),
  onHudMirror:    on('hud:mirror'),
  onNotice:       on('notch:notice'),
  onLooking:      on('notch:looking'),
  onTour:         on('notch:tour'),
  onSay:          on('notch:say'),
  setInteractive: v => ipcRenderer.send('notch:interactive', { interactive: !!v }),
  setFocus:       v => ipcRenderer.send('notch:focusable', { focus: !!v }),
  reportActivity: send('notch:activity'),
});

contextBridge.exposeInMainWorld('nextOverlay', {
  ready:          () => ipcRenderer.invoke('overlay:ready'),
  onItems:        on('overlay:items'),
  onFailed:       on('overlay:failed'),
  setInteractive: v => ipcRenderer.send('overlay:interactive', { interactive: !!v }),
  act:            send('overlay:action'),
  painted:        send('overlay:painted'),
  region:         send('overlay:region'),
  override:       p => ipcRenderer.invoke('overlay:override', p),
});

contextBridge.exposeInMainWorld('nextTutor', {
  ready:        () => ipcRenderer.invoke('tutor:ready'),
  onOpen:       on('tutor:open'),
  onQuiet:      on('tutor:quiet'),
  onVoiceOwner: on('voice:owner'),
  mic:          v => ipcRenderer.invoke('tutor:mic', { on: !!v }),
  pin:          () => ipcRenderer.invoke('tutor:pin'),
  hide:         () => ipcRenderer.send('tutor:hide'),
});
