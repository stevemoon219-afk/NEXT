'use strict';
/** Registers NEXT's notch hotkeys and remembers which ones macOS refused. */
const { globalShortcut } = require('electron');

function createShortcuts({ log = console.warn } = {}) {
  const mine = new Set();
  const failed = [];

  return {
    /** @param {{label: string, accelerator: string, run: () => void}[]} entries */
    register(entries) {
      for (const { label, accelerator, run } of entries) {
        let ok = false;
        // Throws on a malformed accelerator; returns false when another app holds it.
        try { ok = !mine.has(accelerator) && globalShortcut.register(accelerator, run); }
        catch (e) { log(`[stealth] invalid hotkey "${accelerator}": ${e.message}`); }
        if (ok) mine.add(accelerator);
        else { failed.push({ label, accelerator }); log(`[stealth] hotkey unavailable: ${accelerator} (${label})`); }
      }
    },
    isRegistered: accelerator => mine.has(accelerator),
    failed: () => failed,
    unregister() {
      for (const a of mine) globalShortcut.unregister(a);
      mine.clear();
      failed.length = 0;
    },
  };
}

module.exports = { createShortcuts };
