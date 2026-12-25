/** window.nextNotch in the app; an in-page stand-in when opened in a plain browser. */
function stub() {
  const bus = {};
  const on = ch => cb => { (bus[ch] ||= new Set()).add(cb); return () => bus[ch].delete(cb); };
  const emit = (ch, v) => bus[ch]?.forEach(cb => cb(v));
  const makeGeometry = () => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 480;
    const h = typeof window !== 'undefined' ? window.innerHeight : 620;
    const nw = 185;
    return {
      displayId: 0, hasNotch: true, screen: { width: w, height: h },
      notch: { x: Math.max(0, (w - nw) / 2), y: 0, width: nw, height: 32 },
      window: { x: 0, y: 0, width: w, height: h }, menuBarHeight: 33,
    };
  };
  let stealth = false;
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => emit('geometry', makeGeometry()));
  }
  return {
    getMode: async () => ({ stealth, handsFree: false }),
    setStealth: async v => { stealth = v === 'toggle' ? !stealth : !!v; emit('mode', { stealth, source: 'renderer' }); return { stealth }; },
    onMode: on('mode'), onSettings: on('settings'),
    getGeometry: async () => makeGeometry(), onGeometry: on('geometry'),
    onSummon: on('summon'), onQuickHide: on('hide'),
    setInteractive() {}, setFocus() {}, reportActivity() {},
    onHudMirror: on('mirror'), getVoiceOwner: async () => ({ owner: 'notch' }), onVoiceOwner: on('owner'),
    openHud() {}, closeHud() {}, openTutor() {},
    emit,
  };
}
export const inBrowser = !window.nextNotch;
export const bridge = window.nextNotch || (window.__notchStub = stub());   // exposed so a test can drive the page
