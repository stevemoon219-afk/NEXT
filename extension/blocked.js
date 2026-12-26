// The warning page. No remote code, and everything from a page is shown as plain text.
'use strict';
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search), host = params.get('h') || '';
const send = (type, more = {}) => chrome.runtime.sendMessage({ type, host, ...more });
// Real clicks and keys only, so a script or another page can't press these.
const on = (id, fn) => $(id).addEventListener('click', e => { if (e.isTrusted) fn(); });
const show = (id, yes = true) => { $(id).hidden = !yes; };
const LEARN = {
  SOCIAL_ENGINEERING: ['antiphishing.org', 'https://www.antiphishing.org/'],
  MALWARE: ['Google Search Central', 'https://developers.google.com/search/docs/monitor-debug/security/malware'],
  UNWANTED_SOFTWARE: ['Google’s Unwanted Software Policy', 'https://www.google.com/about/unwanted-software-policy.html'],
};
let info = null;

function link(text, href) { const a = document.createElement('a'); a.textContent = text; a.href = href; a.rel = 'noreferrer'; a.target = '_blank'; return a; }
function address(el, url, site) {
  let u; try { u = new URL(url); } catch { el.textContent = url; return; }
  const cut = u.hostname.endsWith(site) ? u.hostname.length - site.length : 0, b = document.createElement('b');
  b.textContent = u.hostname.slice(cut);
  el.replaceChildren(`${u.protocol}//${u.hostname.slice(0, cut)}`, b, (u.port ? `:${u.port}` : '') + (u.pathname + u.search).slice(0, 160));
}

async function answer(step, more) {
  $('error').textContent = '';
  const r = await send('override', { step, ...more });
  if (r?.error) {
    $('error').textContent = r.error;
    if (r.status === 409 && step === 'start') {           // NEXT restarted since
      const b = document.createElement('button'); b.textContent = 'Check the page again';
      b.addEventListener('click', e => e.isTrusted && send('again'));
      $('error').append(' ', b);
    }
    return null;
  }
  return r;
}

async function begin() {
  const r = await answer('start');
  if (!r) return;
  show('override');
  let left = r.wait;
  const tick = () => {
    $('timer').textContent = left > 0 ? `You can answer in ${left} s.` : '';
    if (left-- > 0) { setTimeout(tick, 1000); return; }
    for (const id of ['typed', 'finish', 'always']) $(id).disabled = false;
    $('typed').focus();
  };
  tick();
}

async function start() {
  if (window !== window.top) return;                      // never inside another page, where a click could be tricked
  info = await send('details');
  document.querySelector('main').hidden = false;
  send('loaded');
  $('back').focus();
  if (!info) { $('title').textContent = 'NEXT blocked this page.'; show('why', false); show('mistake', false); return; }
  document.title = `Blocked: ${info.host}`;
  $('title').textContent = info.title;
  address($('address'), info.url, info.site);
  $('evidence').replaceChildren(...info.evidence.map(e => { const li = document.createElement('li'); li.textContent = e.text; return li; }));
  $('risk').textContent = info.risk;
  if (LEARN[info.advisory]) {
    $('google').replaceChildren(link('Advisory provided by Google', 'https://developers.google.com/safe-browsing/v4/advisory'),
      '. Google can’t guarantee that its information is complete and free of errors: some risky sites may be missing, and some safe sites may be listed by mistake. Learn more at ',
      link(...LEARN[info.advisory]), '.');
    show('google');
  }
  if (params.get('step') === 'forms') { show('forms'); show('mistake', false); }
}

on('back', () => send('back'));
on('why', () => {
  show('proof');
  const boxes = Object.values(info.boxes || {});
  if (info.shot && $('figure').hidden) {
    const img = new Image(); img.src = info.shot; img.alt = 'A picture of the page. It can’t do anything.';
    $('figure').replaceChildren(img, ...boxes.map(b => {
      const i = document.createElement('i');
      Object.assign(i.style, { left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${b[2] * 100}%`, height: `${b[3] * 100}%` });
      return i;
    }));
    show('figure');
  }
  $('proofText').textContent = `The part that says who owns this page is underlined in the address: ${info.site}.`
    + (info.shot ? ' The picture shows the page as it was. Nothing in it works.' : ' The page was stopped before it was drawn, so there is no picture.');
});
on('mistake', () => { show('mistake', false); begin(); });
on('finish', async () => { if (await answer('finish', { typed: $('typed').value })) send('open'); });
on('always', async () => {
  if (!await answer('finish', { typed: $('typed').value })) return;
  $('trustHost').textContent = host; show('override', false); show('trust'); $('trustNo').focus();
});
on('trustYes', async () => { if (await answer('trust')) send('open'); });
on('trustNo', () => send('open'));
on('formsOn', async () => { if (await answer('forms')) send('open'); });
start();
