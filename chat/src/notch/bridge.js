/** window.nextNotch in the app; an in-page stand-in when opened in a plain browser. */
function stub() {
  const bus = {};
  const on = ch => cb => { (bus[ch] ||= new Set()).add(cb); return () => bus[ch].delete(cb); };
  const emit = (ch, v) => bus[ch]?.forEach(cb => cb(v));
  const geometry = {
    displayId: 0, hasNotch: true, screen: { width: 480, height: 620 },
    notch: { x: 147.5, y: 0, width: 185, height: 32 }, window: { x: 0, y: 0, width: 480, height: 620 }, menuBarHeight: 33,
  };
  let stealth = false;
  return {
    getMode: async () => ({ stealth, handsFree: false }),
    setStealth: async v => { stealth = v === 'toggle' ? !stealth : !!v; emit('mode', { stealth, source: 'renderer' }); return { stealth }; },
    onMode: on('mode'), onSettings: on('settings'),
    getGeometry: async () => geometry, onGeometry: on('geometry'),
    onSummon: on('summon'), onQuickHide: on('hide'),
    setInteractive() {}, setFocus() {}, reportActivity() {},
    onHudMirror: on('mirror'), getVoiceOwner: async () => ({ owner: 'notch' }), onVoiceOwner: on('owner'),
    openHud() {}, closeHud() {},
    emit,
  };
}
export const inBrowser = !window.nextNotch;
export const bridge = window.nextNotch || (window.__notchStub = stub());   // exposed so a test can drive the page
