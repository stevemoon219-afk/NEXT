'use strict';
/**
 * Preload — the only bridge between the widget window's web content and the
 * Electron main process. Exposes a tiny, explicit API; no raw ipcRenderer leaks.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nextDesktop', {
  isElectron: true,
  hide:              () => ipcRenderer.send('panel:hide'),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('panel:toggle-pin'),
  openFullWindow:    () => ipcRenderer.send('panel:open-full'),
  minimize:          () => ipcRenderer.send('panel:minimize'),
  toggleMaximize:    () => ipcRenderer.send('panel:toggle-maximize'),
  quit:              () => ipcRenderer.send('panel:quit'),
});
