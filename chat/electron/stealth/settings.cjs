'use strict';
/** notch-settings.json: load, validate, save atomically. No Electron dependency. */
const fs   = require('fs');
const path = require('path');

const DEFAULTS = Object.freeze({
  stealth:         false,
  handsFree:       false,
  hotkeyStealth:   'Control+Option+N',
  hotkeySummon:    'Control+Option+T',
  hotkeyListen:    'Control+Option+L',
  hotkeyQuickHide: 'Control+Option+H',
  hotkeyExplain:   'Control+Option+E',
  hotkeyTutor:     'Control+Option+B',
  hotkeyStop:      'Control+Option+Command+Escape',
});

// The first default for hotkeySummon. macOS uses it to switch keyboard languages.
const TAKEN_BY_MACOS = 'Control+Option+Space';

/** Keep only known keys of the right type; anything else falls back to its default. */
function validate(raw) {
  const out = { ...DEFAULTS };
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, def] of Object.entries(DEFAULTS)) {
    const v = raw[key];
    if (typeof v !== typeof def) continue;
    if (typeof v === 'string' && (!v.trim() || v === TAKEN_BY_MACOS)) continue;
    out[key] = v;
  }
  return out;
}

function createSettings(userDataPath, { log = console.warn } = {}) {
  const file = path.join(userDataPath, 'notch-settings.json');

  function load() {
    try { return validate(JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch (e) {
      if (e.code !== 'ENOENT') log(`[stealth] unreadable settings, using defaults: ${e.message}`);
      return { ...DEFAULTS };
    }
  }

  let current = load();

  function update(patch) {
    // Re-read first so hotkeys edited by hand while NEXT is running aren't overwritten.
    const { stealth, handsFree } = current;
    current = validate({ ...load(), stealth, handsFree, ...patch });
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(userDataPath, { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(current, null, 2) + '\n');
      fs.renameSync(tmp, file);
    } catch (e) {
      log(`[stealth] could not save settings: ${e.message}`);   // the in-memory value still applies
      try { fs.unlinkSync(tmp); } catch { /* never created */ }
    }
    return current;
  }

  return { file, get: () => current, update };
}

module.exports = { DEFAULTS, createSettings };
