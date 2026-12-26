// In every page, before its own scripts. Holds forms and downloads until the address has been
// checked, locks the page on a level 3 verdict, and reports facts such as "has a password field".
// It never reads what is typed and never sends page text.
'use strict';
(() => {
  if (!/^https?:$/.test(location.protocol)) return;
  const HOLD_MS = 800, PAUSE_MS = 3000, HOVER_MS = 350;
  const TOP = window === window.top;
  const RISKY_FILE = /\.(dmg|pkg|mpkg|iso|app|command|terminal|scpt|exe|msi)$|\.(app|mac\w*|osx|darwin)[\w.-]*\.zip$/i;
  // free: nothing is stopped. hold: waiting for the first answer. limited: opened by an override. lock: level 3.
  let state = 'hold', verdict = null, sent = '', waited = new WeakSet(), terminal = '', markers = {};
  const ask = m => chrome.runtime.sendMessage(m).catch(() => null);      // null after the extension reloads

  // ── What gets stopped ──────────────────────────────────────────────────
  const linkOf = e => e.composedPath().find(n => n instanceof Element && n.matches?.('a[href], area[href]'));
  const buttonOf = e => e.composedPath().find(n => n instanceof Element && n.matches?.('button, input[type=submit], input[type=image], [role=button]'));
  const isDownload = a => a.hasAttribute('download') || RISKY_FILE.test(a.pathname || '');
  const isAway = a => /^https?:$/.test(a.protocol) && a.host !== location.host;
  const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  const submits = b => b && b.form && (b.type === 'submit' || b.type === 'image');

  function guard(e) {
    if (state === 'free' && verdict?.level !== 2) return;
    if (state === 'lock') { if (e.cancelable) stop(e); return; }
    const a = e.type === 'click' ? linkOf(e) : null, b = e.type === 'click' ? buttonOf(e) : null;
    const form = e.type === 'submit' || submits(b), file = a && isDownload(a);
    if (state === 'hold') { if (form || file || (a && isAway(a))) stop(e); return; }
    if (state === 'limited') { if (form || file) { stop(e); ask({ type: 'limited' }); } return; }
    // Level 2: the risky button waits three seconds, once.
    const risky = form && secretForm(e.type === 'submit' ? e.target : b.form) ? (e.submitter || b || e.target) : null;
    if (risky && !waited.has(risky.form || risky)) { stop(e); pause(risky, risky.form || risky); }
  }
  for (const t of ['click', 'auxclick', 'submit', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'touchstart',
    'keydown', 'keypress', 'keyup', 'beforeinput', 'paste', 'cut', 'drop', 'dragstart', 'contextmenu']) {
    window.addEventListener(t, guard, { capture: true, passive: false });
  }

  function pause(el, once, extra = {}) {
    waited.add(once);
    const old = [el.style.outline, el.style.opacity];
    el.style.outline = '3px solid #ffb547'; el.style.opacity = '.55';
    setTimeout(() => { [el.style.outline, el.style.opacity] = old; }, PAUSE_MS);
    ask({ type: 'show', rect: screenRect(el), page: look(), ...extra });
  }

  // Raw numbers: the worker knows the tab's zoom and turns them into macOS points.
  const area = () => ({ x: screenX, y: screenY, outer: outerHeight, w: innerWidth, h: innerHeight });
  const screenRect = el => { const r = el.getBoundingClientRect(); return TOP ? { ...area(), el: [r.x, r.y, r.width, r.height] } : null; };

  // ── What the page is like ──────────────────────────────────────────────
  const shown = el => el.getClientRects().length > 0;
  const CARD = 'input[autocomplete~="cc-number"], input[autocomplete~="cc-csc"], input[name*="cardnumber" i], input[id*="cardnumber" i], input[name*="cvc" i], input[name*="cvv" i]';
  const field = () => [...document.querySelectorAll('input[type=password]')].find(shown);
  const card = () => [...document.querySelectorAll(CARD)].find(shown);
  const secretForm = f => !!f?.querySelector?.(`input[type=password], ${CARD}`);
  const hostOf = f => { try { return new URL(f.getAttribute('action') || '', location.href).hostname; } catch { return ''; } };
  const ALERTS = /\b(your|this) (mac|computer|pc|device|system|iphone) (is|has been|was|may be) (infected|locked|blocked|hacked|compromised|at risk)|\bvirus(es)? (detected|found|alert)|(apple|microsoft|windows|macos) (defender )?(security|support) (alert|warning)|바이러스(가|에) (발견|감염)/i;
  const PHONE = /(call|toll.?free|support|helpline|전화)[^\n]{0,60}(\+?\d{0,2}[\s.-]?\(?\d{3}\)?[\s.-]\d{3,4}[\s.-]\d{4})/i;

  function look() {
    const p = field(), c = card(), f = (p || c)?.form;
    const page = { password: !!p, card: !!c, forms_to: f ? hostOf(f) : '' };
    markers = { form: f && shown(f) ? f : p || c || null, text: markers.text || null };
    if (!TOP) return page;                                   // an advert's words say nothing about the page
    if (terminal) page.terminal = terminal;
    const text = document.body?.innerText?.slice(0, 4001) || '';
    if (text.length < 4000 && ALERTS.test(text)) {           // short pages only: articles about scams are long
      page.alert = true; page.phone = PHONE.test(text); page.fullscreen = !!document.fullscreenElement;
    }
    return page;
  }
  async function report() {
    if (state === 'lock') return;
    const page = look(), key = JSON.stringify(page);
    if (key === sent || !Object.values(page).some(Boolean)) return;
    sent = key;
    take(await ask({ type: 'page', page }));
  }
  let due = 0;
  const later = () => { if (!due) due = setTimeout(() => { due = 0; report(); }, 300); };

  // ── A hidden command for Terminal ──────────────────────────────────────
  const SHELL = /\b(curl|wget|base64|osascript|bash|zsh|powershell|mshta|iex|eval)\b/i;
  const ENCODED = /base64\s+(-d|-D|--decode)\b|\s-e(nc|ncodedcommand)?\s+[A-Za-z0-9+/=]{40,}|\\x[0-9a-f]{2}(\\x[0-9a-f]{2}){10,}/i;
  const TOLD = /(terminal|터미널|powershell|win(dows)?\s*\+\s*r)/i, PASTE = /(paste|붙여\s?넣|⌘\s*v|cmd\s*\+\s*v|command\s*\+\s*v|ctrl\s*\+\s*v)/i;
  const squash = s => s.replace(/^[\s$%#>]+/gm, '').replace(/\s+/g, '');
  function copied(text) {
    if (!TOP || !SHELL.test(text)) return;
    const words = document.body?.innerText || '';
    if (!TOLD.test(words) || !PASTE.test(words)) return;
    const visible = squash(words + [...document.querySelectorAll('input, textarea')].filter(shown).filter(i => i.type !== 'password').map(i => i.value).join('\n'));
    const hidden = text.split('\n').some(l => SHELL.test(l) && !visible.includes(squash(l)));
    if (!ENCODED.test(text) && !hidden) return;
    terminal = ENCODED.test(text) ? 'encoded' : 'hidden';
    markers.text = [...document.querySelectorAll('p, li, h1, h2, h3, div')].reverse().find(e => shown(e) && TOLD.test(e.innerText)) || null;
    report();
  }
  document.addEventListener('next-guard-copied', e => copied(String(e.detail || '')));
  window.addEventListener('copy', e => queueMicrotask(() => { try { copied(e.clipboardData.getData('text/plain')); } catch { /* nothing was set */ } }));

  // ── Links Steve points at ──────────────────────────────────────────────
  let hover = 0;
  window.addEventListener('mouseover', e => {
    clearTimeout(hover);
    if (!TOP || !e.isTrusted || state === 'lock') return;
    const a = linkOf(e);
    if (a && isAway(a)) hover = setTimeout(() => ask({ type: 'hover', url: a.href, rect: screenRect(a) }), HOVER_MS);
  }, { capture: true, passive: true });

  // ── Verdicts ───────────────────────────────────────────────────────────
  function take(v) {
    if (!v || state === 'lock') return;
    verdict = v;
    if (v.level === 3 && !v.override) { lock(); return; }
    state = v.override && !v.forms ? 'limited' : 'free';
  }
  function lock() {
    if (state === 'lock') return;
    state = 'lock';
    window.stop();
    document.activeElement?.blur?.();
  }
  /** What the worker needs for the shield and for "Show me why". */
  function facts() {
    look();
    const boxes = {}, el = document.documentElement;
    for (const [k, m] of Object.entries(markers)) if (m?.isConnected) { const r = m.getBoundingClientRect(); boxes[k] = [r.x / innerWidth, r.y / innerHeight, r.width / innerWidth, r.height / innerHeight]; }
    return { rect: document.visibilityState === 'visible' && document.hasFocus() ? area() : null, boxes, drawn: !!el && el.scrollHeight > 0 };
  }
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (m.type === 'lock') { lock(); if (TOP) reply(facts()); }
    else if (m.type === 'verdict') { if (!TOP || m.url.split('#')[0] === location.href.split('#')[0]) take(m.verdict); }     // not one for the next page
    else if (m.type === 'where' && TOP) reply(document.visibilityState === 'visible' ? area() : null);
  });

  async function begin() {
    state = 'hold'; sent = '';
    const release = setTimeout(() => { if (state === 'hold') state = 'free'; }, HOLD_MS);
    const first = await ask({ type: 'start', url: location.href });
    if (!first || first.known) { if (state === 'hold') state = 'free'; }
    take(await ask({ type: 'verdict', url: location.href }));
    clearTimeout(release);
    if (state === 'hold') state = 'free';
    later();
  }
  begin();
  window.addEventListener('pageshow', e => { if (e.persisted) begin(); });
  window.addEventListener('focusin', later, true);
  document.addEventListener('fullscreenchange', later);
  document.addEventListener('DOMContentLoaded', later);
  new MutationObserver(later).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'autocomplete'] });
})();
