'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { createSettings, DEFAULTS } = require('../settings.cjs');

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'next-settings-'));
const quiet = { log: () => {} };
const write = (d, s) => fs.writeFileSync(path.join(d, 'notch-settings.json'), s);

test('missing file gives defaults', () => {
  assert.deepEqual(createSettings(dir(), quiet).get(), DEFAULTS);
});

test('corrupt file gives defaults and can be saved over', () => {
  const d = dir(); write(d, '{"stealth": tr');
  const s = createSettings(d, quiet);
  assert.deepEqual(s.get(), DEFAULTS);
  s.update({ stealth: true });
  assert.equal(createSettings(d, quiet).get().stealth, true);
});

test('missing and wrongly typed keys fall back one by one', () => {
  const d = dir(); write(d, '{"stealth":"yes","handsFree":true,"hotkeySummon":" ","hotkeyStealth":"F5"}');
  assert.deepEqual(createSettings(d, quiet).get(), { ...DEFAULTS, handsFree: true, hotkeyStealth: 'F5' });
});

test('the old summon hotkey, which macOS owns, moves to the new default', () => {
  const d = dir(); write(d, '{"hotkeySummon":"Control+Option+Space","handsFree":true}');
  assert.deepEqual(createSettings(d, quiet).get(), { ...DEFAULTS, handsFree: true });
});

test('save is atomic: new inode by rename, no temp file left', () => {
  const d = dir(); const s = createSettings(d, quiet);
  s.update({ stealth: true });
  const before = fs.statSync(s.file).ino;
  s.update({ stealth: false });
  assert.notEqual(fs.statSync(s.file).ino, before);
  assert.deepEqual(fs.readdirSync(d), ['notch-settings.json']);
});

test('hotkeys edited by hand while running survive a save', () => {
  const d = dir(); const s = createSettings(d, quiet);
  write(d, JSON.stringify({ hotkeyStealth: 'F6', stealth: false }));
  s.update({ stealth: true });
  assert.deepEqual(createSettings(d, quiet).get(), { ...DEFAULTS, stealth: true, hotkeyStealth: 'F6' });
});

test('an unwritable folder keeps the value in memory', () => {
  const d = dir(); write(d, '{}');
  const s = createSettings(path.join(d, 'notch-settings.json'), quiet);   // a file, not a folder
  assert.equal(s.update({ stealth: true }).stealth, true);
  assert.equal(s.get().stealth, true);
});
