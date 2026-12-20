'use strict';
/**
 * Where the notch is, in points with a top-left origin.
 *
 * Electron doesn't expose NSScreen's safe area, so ask AppKit through the built-in
 * osascript (no dependency). `notch` is relative to the island window.
 */
const { execFile } = require('child_process');

const WINDOW_SIZE = { width: 480, height: 620 };   // the island animates inside this
const FALLBACK_WIDTH = 180;                        // centre reference on displays without a notch

const JXA = `
ObjC.import("AppKit");
JSON.stringify($.NSScreen.screens.js.map(s => ({
  id:    s.deviceDescription.objectForKey("NSScreenNumber").js,
  top:   s.safeAreaInsets.top,
  left:  s.auxiliaryTopLeftArea,
  right: s.auxiliaryTopRightArea,
  frame: s.frame,
})))`;

function readScreens() {
  return new Promise(resolve => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA], { timeout: 4000 }, (err, out) => {
      if (err) return resolve([]);
      try { resolve(JSON.parse(out)); } catch { resolve([]); }
    });
  });
}

/** Pure: combine an Electron display with its NSScreen record (or undefined). */
function buildGeometry(display, ns) {
  const b = display.bounds;
  const menuBarHeight = Math.max(0, display.workArea.y - b.y);
  const gap = ns?.left && ns?.right ? ns.right.origin.x - (ns.left.origin.x + ns.left.size.width) : 0;
  const hasNotch = !!ns && ns.top > 0 && gap > 0;

  const width   = hasNotch ? gap : FALLBACK_WIDTH;
  const height  = hasNotch ? ns.top : menuBarHeight;
  const offsetX = hasNotch ? ns.left.origin.x + ns.left.size.width - ns.frame.origin.x : (b.width - width) / 2;
  const absX    = b.x + offsetX;

  const win = {
    x: Math.round(absX + width / 2 - WINDOW_SIZE.width / 2),
    y: b.y,
    width: WINDOW_SIZE.width,
    height: Math.min(WINDOW_SIZE.height, b.height),
  };
  return {
    displayId: display.id,
    hasNotch,
    screen: { width: b.width, height: b.height },
    notch:  { x: absX - win.x, y: 0, width, height },
    window: win,
    menuBarHeight,
  };
}

async function readGeometry(display) {
  const screens = process.platform === 'darwin' ? await readScreens() : [];
  return buildGeometry(display, screens.find(s => Number(s.id) === display.id));
}

module.exports = { readGeometry, buildGeometry };
