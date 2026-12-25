'use strict';
/** Menu bar icon. Clicking it only ever shows the menu: there is deliberately no click handler. */
const { Tray, Menu, nativeImage } = require('electron');
const path = require('path');

const pretty = a => a
  .replace(/CommandOrControl|CmdOrCtrl|Command|Cmd/gi, '⌘')   // before Control: it contains that word
  .replace(/Control|Ctrl/gi, '⌃').replace(/Option|Alt/gi, '⌥').replace(/Shift/gi, '⇧')
  .replace(/\+/g, '');

/** getModel() => { stealth, handsFree, hotkeys: {stealth, summon, quickHide, listen, explain, tutor, stop}, hover, failed, extras } */
function createTray({ iconDir, getModel, actions }) {
  const load = name => {
    const img = nativeImage.createFromPath(path.join(iconDir, name));   // picks up the @2x file itself
    img.setTemplateImage(true);
    return img;
  };
  const icons = { off: load('iconTemplate.png'), on: load('iconStealthTemplate.png') };
  let tray = null;
  let menu = null;

  function buildMenu(m) {
    // An accelerator macOS refused must not be advertised next to its item.
    const key = a => (m.failed.some(f => f.accelerator === a) ? {} : { accelerator: a });
    return Menu.buildFromTemplate([
      { id: 'stealth', label: 'Stealth', type: 'checkbox', checked: m.stealth, ...key(m.hotkeys.stealth), click: actions.toggleStealth },
      { id: 'quick-hide', label: 'Quick Hide', ...key(m.hotkeys.quickHide), click: actions.quickHide },
      { type: 'separator' },
      { id: 'open-hud', label: 'Open NEXT', click: actions.openHud },
      { id: 'summon', label: 'Ask NEXT', ...key(m.hotkeys.summon), click: actions.summon },
      { id: 'hands-free', label: 'Always Listening', type: 'checkbox', checked: m.handsFree, ...key(m.hotkeys.listen), click: actions.toggleHandsFree },
      { type: 'separator' },
      { id: 'explain', label: 'Explain What I’m Pointing At', ...key(m.hotkeys.explain), click: actions.explain },
      { id: 'tutor', label: 'Tutor', ...key(m.hotkeys.tutor), click: actions.tutor },
      { id: 'hover', label: 'Hover Teaching (hold ⌥)', type: 'checkbox', checked: m.hover, click: actions.toggleHover },
      { type: 'separator' },
      { id: 'stop', label: 'Stop Everything', ...key(m.hotkeys.stop), click: actions.stop },
      ...(m.failed.length ? [{ type: 'separator' }] : []),
      ...m.failed.map(f => ({ label: `Hotkey unavailable: ${pretty(f.accelerator)} (${f.label})`, enabled: false })),
      { type: 'separator' },
      ...(m.extras.length ? [...m.extras, { type: 'separator' }] : []),
      { id: 'quit', label: 'Quit NEXT', click: actions.quit },
    ]);
  }

  return {
    refresh() {
      const m = getModel();
      const icon = m.stealth ? icons.on : icons.off;
      if (!tray) tray = new Tray(icon); else tray.setImage(icon);
      tray.setToolTip(`NEXT: stealth ${m.stealth ? 'on' : 'off'}`);
      menu = buildMenu(m);
      tray.setContextMenu(menu);
    },
    tray: () => tray,
    menu: () => menu,
    destroy() { tray?.destroy(); tray = null; menu = null; },
  };
}

module.exports = { createTray };
