// NEXT Guard's worker: asks NEXT's backend about each address, and keeps dangerous ones blocked.
// Chrome stops an idle worker, so everything worth keeping is in chrome.storage.session.
'use strict';
const API = 'http://localhost:8000';
const DAY = 86400000, KNOWN_DAYS = 30, FRESH_MS = 240000, OPEN_MIN = 10, PAUSE_MS = 3000;
const BLOCK = 1, ALLOW = 10;                              // rule priorities: an override outranks the block
const session = chrome.storage.session, local = chrome.storage.local;
const get = async (store, key, or = null) => (await store.get(key))[key] ?? or;
const hostOf = url => { try { return new URL(url).hostname; } catch { return ''; } };
const isWeb = url => /^https?:/i.test(url || '');
const pending = new Map();                                // tab and address -> the check that is running

// ── NEXT's backend ─────────────────────────────────────────────────────────
async function post(path, body, ms = 1500) {
  const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { status: r.status });
  return d;
}
const UNCHECKED = { level: 0, checked: false, on: false, note: 'Not checked: NEXT isn’t answering.' };
const ask = (url, more = {}, ms) => post('/api/guard/check', { url, ...more }, ms).catch(() => UNCHECKED);

// ── Sites Steve has used in the last 30 days: kept here, never sent ────────
async function known(url) { return Date.now() - ((await get(local, 'visits', {}))[hostOf(url)] || 0) < KNOWN_DAYS * DAY; }
async function visited(url) {
  const visits = await get(local, 'visits', {}), now = Date.now();
  visits[hostOf(url)] = now;
  await local.set({ visits: Object.fromEntries(Object.entries(visits).filter(([, t]) => now - t < KNOWN_DAYS * DAY)) });
}

// ── One page ───────────────────────────────────────────────────────────────
const tabKey = id => `tab${id}`;
const patchTab = async (id, more) => { const t = { ...await get(session, tabKey(id), {}), ...more }; await session.set({ [tabKey(id)]: t }); return t; };

function badge(tabId, v) {
  const [text, color] = v.level === 3 ? ['!', '#ff5d6c'] : v.level === 2 ? ['!', '#ffb547'] : v.checked ? ['', '#4f8cff'] : ['?', '#7a859e'];
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  chrome.action.setTitle({ tabId, title: `NEXT Guard: ${v.level ? v.title : v.note || 'Not checked.'}` }).catch(() => {});
}

function check(tabId, url, page = null) {
  const key = `${tabId} ${url} ${page ? JSON.stringify(page) : ''}`;
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      let v = await ask(url, page ? { page } : {});
      if (v.threats === 'pending') {                      // the page isn't held for this; the answer still counts
        ask(url, { wait: true, ...(page ? { page } : {}) }, 8000).then(late => settle(tabId, url, late));
      }
      await settle(tabId, url, v);
      return v;
    })().finally(() => setTimeout(() => pending.delete(key), 1000)));
  }
  return pending.get(key);
}
async function settle(tabId, url, v) {
  const t = await get(session, tabKey(tabId), {});
  if (t.url && t.url !== url) return;                     // Steve has moved on
  if (t.verdict && t.verdict.level > v.level && t.verdict.url === url) return;       // page evidence outranks a plain address check
  await patchTab(tabId, { url, verdict: { ...v, url, at: Date.now() } });
  badge(tabId, v);
  if (v.level === 3 && !v.override) await block(tabId, url, v);
  else {
    chrome.tabs.sendMessage(tabId, { type: 'verdict', url, verdict: v }).catch(() => {});
    if (v.level === 2 && !v.evidence.some(e => e.highlight === 'form')) show(tabId, url);
  }
}
/** The orange bubble, at the top of the page when there is no button to point at. */
async function show(tabId, url) {
  const f = await chrome.tabs.sendMessage(tabId, { type: 'where' }, { frameId: 0 }).catch(() => null);
  const a = f && await points(tabId, f);
  const { page } = await get(session, tabKey(tabId), {});
  if (a) ask(url, { show: true, page: page?.url === url ? page.facts : {}, rect: [a[0] + a[2] / 2 - 60, a[1], 120, 6] });
}

/** Page numbers -> macOS points. Outer sizes ignore the tab's zoom; inner sizes don't. */
async function points(tabId, g) {
  if (!g) return null;
  const z = await chrome.tabs.getZoom(tabId).catch(() => 1);
  const x = g.x, y = g.y + Math.max(0, g.outer - g.h * z);
  return g.el ? [x + g.el[0] * z, y + g.el[1] * z, Math.max(4, g.el[2] * z), Math.max(4, g.el[3] * z)] : [x, y, g.w * z, g.h * z];
}

// ── The browser block ──────────────────────────────────────────────────────
const escape = s => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
/** This exact host only. Google sometimes lists one page of a big site: then only that page is blocked. */
function pattern(host, scope) {
  const path = scope && scope.includes('/') ? scope.slice(scope.indexOf('/')) : '/';
  const rest = path === '/' ? '([/?]|$)' : path.endsWith('/') ? escape(path) : `${escape(path)}([?]|$)`;
  return `^https?://([^/@]*@)?${escape(host)}(:[0-9]+)?${rest}`;
}
const rulesOf = async host => (await chrome.declarativeNetRequest.getSessionRules()).filter(r => r.condition.regexFilter.startsWith(pattern(host).slice(0, -8)));
let queue = Promise.resolve();                            // rule numbers must not clash
const setRule = (host, rule) => (queue = queue.catch(() => {}).then(async () => {
  const all = await chrome.declarativeNetRequest.getSessionRules();
  if (all.some(r => r.priority === rule.priority && r.condition.regexFilter === rule.condition.regexFilter)) return;
  await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ id: Math.max(0, ...all.map(r => r.id)) + 1, ...rule }] });
}));
const dropRules = async (host, priority) => {
  const ids = (await rulesOf(host)).filter(r => !priority || r.priority === priority).map(r => r.id);
  if (ids.length) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
};
const page = host => chrome.runtime.getURL(`blocked.html?h=${encodeURIComponent(host)}`);

async function block(tabId, url, v) {
  const host = hostOf(url);
  // The page lock goes first; its answer is the area for the shield and where the evidence is.
  const facts = await Promise.race([
    chrome.tabs.sendMessage(tabId, { type: 'lock' }, { frameId: 0 }).catch(() => null), new Promise(r => setTimeout(r, 200, null))]);
  chrome.tabs.sendMessage(tabId, { type: 'lock' }).catch(() => {});             // and its frames
  const rect = facts?.rect && await points(tabId, facts.rect);
  if (rect) post('/api/guard/shield', { rect, host }).catch(() => {});
  let shot = '';
  if (facts?.drawn && facts.rect) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab?.active) shot = await Promise.race([chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 60 }).catch(() => ''), new Promise(r => setTimeout(r, 400, ''))]);
  }
  await session.set({ [`blocked ${host}`]: { url, host, title: v.title, evidence: v.evidence, risk: v.risk, site: v.site, advisory: v.advisory, shot, boxes: facts?.boxes || {} } });
  await patchTab(tabId, { shield: !!rect });
  await setRule(host, {
    priority: BLOCK, action: { type: 'redirect', redirect: { extensionPath: `/blocked.html?h=${encodeURIComponent(host)}` } },
    condition: { regexFilter: pattern(host, v.scope), resourceTypes: ['main_frame', 'sub_frame'] } });
  await chrome.tabs.update(tabId, { url: page(host) }).catch(() => {});
}
async function release(tabId) {
  const t = await get(session, tabKey(tabId));
  if (!t?.shield) return;
  await patchTab(tabId, { shield: false });
  post('/api/guard/shield', {}).catch(() => {});
}

chrome.webNavigation.onBeforeNavigate.addListener(async d => {
  if (d.frameId !== 0 || !isWeb(d.url)) return;
  await patchTab(d.tabId, { url: d.url, verdict: null });
  check(d.tabId, d.url);
});
chrome.webNavigation.onCommitted.addListener(async d => {
  if (d.frameId !== 0) return;
  if (!isWeb(d.url)) return;
  const t = await get(session, tabKey(d.tabId), {});
  if (t.url !== d.url) {                                  // a redirect: this is the address that counts
    await patchTab(d.tabId, { url: d.url, verdict: null });
    check(d.tabId, d.url);
  }
});
chrome.webNavigation.onCompleted.addListener(async d => {
  if (d.frameId !== 0) return;
  if (d.url.startsWith(chrome.runtime.getURL('blocked.html'))) { release(d.tabId); return; }
  if (!isWeb(d.url)) return;
  const t = await get(session, tabKey(d.tabId), {});
  const v = t.verdict || await check(d.tabId, d.url);
  badge(d.tabId, v);                                      // Chrome clears it when a page loads
  if (v.level < 2 && t.url === d.url) { patchTab(d.tabId, { safe: d.url }); visited(d.url); }
});
chrome.tabs.onRemoved.addListener(async id => { await release(id); session.remove(tabKey(id)); });

// ── Messages from pages and from blocked.html ──────────────────────────────
const own = sender => sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('blocked.html')) && sender.frameId === 0;

async function override(m) {                              // only blocked.html gets here
  const key = `token ${m.host}`;
  if (m.step === 'start') {
    const r = await post('/api/guard/override', { step: 'start', host: m.host });
    await session.set({ [key]: r.token });
    return { wait: r.wait, site: r.site };
  }
  const r = await post('/api/guard/override', { step: m.step, token: await get(session, key), typed: m.typed });
  if (m.step === 'finish') {
    await setRule(m.host, { priority: ALLOW, action: { type: 'allow' }, condition: { regexFilter: pattern(m.host), resourceTypes: ['main_frame', 'sub_frame'] } });
    await chrome.alarms.create(`close ${m.host}`, { delayInMinutes: OPEN_MIN });
  }
  if (m.step === 'trust') { await chrome.alarms.clear(`close ${m.host}`); await dropRules(m.host); }
  return r;
}

const fromBlocked = {
  async details(m) { return get(session, `blocked ${m.host}`); },
  async loaded(m, tab) { await release(tab.id); },
  async back(m, tab) {
    const safe = (await get(session, tabKey(tab.id), {})).safe;
    await chrome.tabs.update(tab.id, { url: safe && hostOf(safe) !== m.host ? safe : 'chrome://newtab/' });
  },
  override,
  /** NEXT restarted and no longer knows about this lock: look at the page again. Another check follows. */
  async again(m, tab) {
    const b = await get(session, `blocked ${m.host}`);
    if (!b) return;
    await dropRules(m.host);
    await chrome.tabs.update(tab.id, { url: b.url });
  },
  async open(m, tab) {
    const b = await get(session, `blocked ${m.host}`);
    if (b) await chrome.tabs.update(tab.id, { url: b.url });
  },
};
const fromPage = {
  async start(m) { return { known: await known(m.url) }; },
  async verdict(m, tab) {
    const t = await get(session, tabKey(tab.id), {}), url = tab.url && isWeb(tab.url) ? tab.url : m.url;
    if (t.verdict?.url === url && Date.now() - t.verdict.at < FRESH_MS) return t.verdict;
    return check(tab.id, url);
  },
  async page(m, tab) {
    const t = await get(session, tabKey(tab.id), {}), url = t.url || tab.url;
    const all = { ...t.page?.url === url ? t.page.facts : {} };
    for (const [k, v] of Object.entries(m.page || {})) if (v) all[k] = v;
    await patchTab(tab.id, { page: { url, facts: all } });
    return check(tab.id, url, all);
  },
  async show(m, tab) { return ask(tab.url, { page: m.page, show: true, repeat: true, rect: await points(tab.id, m.rect) }); },
  async hover(m, tab) {
    if (!isWeb(m.url) || await known(m.url)) return null;
    const v = await ask(m.url, { hover: true, show: true, rect: await points(tab.id, m.rect) });
    return { level: v.level };
  },
  async limited(m, tab) { await chrome.tabs.create({ url: `${page(hostOf(tab.url))}&step=forms`, index: tab.index + 1, openerTabId: tab.id }); },
};
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const fn = own(sender) ? fromBlocked[m?.type] : sender.id === chrome.runtime.id && sender.tab ? fromPage[m?.type] : null;
  if (!fn) return false;
  Promise.resolve(fn(m, sender.tab)).then(reply, e => reply({ error: e.status ? e.message : 'NEXT isn’t answering. Is it running?', status: e.status || 0 }));
  return true;
});

// ── Downloads ──────────────────────────────────────────────────────────────
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  (async () => {
    const url = isWeb(item.finalUrl) ? item.finalUrl : isWeb(item.url) ? item.url : item.referrer;
    if (item.incognito || !isWeb(url)) return;
    const familiar = await known(url) || (isWeb(item.referrer) && await known(item.referrer));
    const v = await ask(url, { download: item.filename, known: familiar, show: true });
    const from = item.referrer && hostOf(item.referrer) !== hostOf(url) ? await ask(item.referrer) : v;
    if (v.level === 3 || [v, from].some(x => x.override && !x.forms) || from.level === 3) await chrome.downloads.cancel(item.id);
    else if (v.level === 2) await new Promise(r => setTimeout(r, PAUSE_MS));
  })().catch(() => {}).finally(() => suggest());
  return true;
});

// ── Clocks ─────────────────────────────────────────────────────────────────
async function hello() { await post('/api/guard/hello', {}).catch(() => {}); }
chrome.alarms.onAlarm.addListener(async a => {
  if (a.name === 'hello') { hello(); return; }
  if (!a.name.startsWith('close ')) return;
  const host = a.name.slice(6);
  await dropRules(host, ALLOW);
  for (const tab of await chrome.tabs.query({})) if (hostOf(tab.url) === host) chrome.tabs.update(tab.id, { url: page(host) });
});
const setup = () => { chrome.alarms.create('hello', { periodInMinutes: .5 }); hello(); };
chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);
