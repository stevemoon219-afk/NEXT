// Runs inside the page: tells content.js what a script puts on the clipboard, so a hidden Terminal
// command can be noticed. Nothing is sent anywhere from here.
(() => {
  const clip = globalThis.navigator?.clipboard, real = clip?.writeText;
  if (!real) return;
  clip.writeText = function writeText(text) {
    try { document.dispatchEvent(new CustomEvent('next-guard-copied', { detail: String(text).slice(0, 20000) })); } catch { /* the page goes first */ }
    return real.apply(this, arguments);
  };
})();
