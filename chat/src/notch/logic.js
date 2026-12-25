/** Pure helpers for the notch: no DOM, no network, covered by logic.test.mjs. */

// ── State machine ───────────────────────────────────────────────────────────
const TRANSITIONS = {
  idle:      { mic: 'listening', submit: 'thinking' },
  listening: { heard: 'thinking', stop: 'idle' },
  thinking:  { speak: 'speaking', settle: 'idle' },
  speaking:  { end: 'idle', interrupt: 'listening' },
};
/** Next state, or the same state when the event isn't allowed there. */
export function transition(state, event, stealth = false) {
  if (event === 'reset') return 'idle';
  if (event === 'speak' && stealth) return state;
  return TRANSITIONS[state]?.[event] ?? state;
}

/** Only a local backend may be named by the page's ?api= parameter. */
export function apiBase(search, origin) {
  const api = new URLSearchParams(search).get('api') || '';
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(api) ? api.replace(/\/$/, '') : origin;
}

// ── Server-sent events ──────────────────────────────────────────────────────
/** Feed it decoded chunks; returns the complete events each chunk finished. */
export function createSseParser() {
  let buf = '';
  return chunk => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    const events = [];
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      try { events.push(JSON.parse(line.slice(6))); } catch { /* malformed line */ }
    }
    return events;
  };
}

// ── Text ────────────────────────────────────────────────────────────────────
export function stripMarkdown(text) {
  return text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, '$1$2')
    .replace(/([.!?:;,])?\s*\n+\s*/g, (_, p) => (p ? `${p} ` : '. '))
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s.]+/, '')
    .trim();
}

/** For reading: drop the emphasis marks but keep lines, lists and code. */
export const tidy = text => text
  .replace(/^```.*$/gm, '')
  .replace(/^#{1,6}\s+/gm, '')
  .replace(/^(\s*)[-*+]\s+/gm, '$1• ')
  .replace(/(\*\*|__)(.+?)\1/g, '$2')
  .replace(/(^|[\s(])\*(\S(?:[^*\n]*\S)?)\*(?=[\s).,;:!?]|$)/gm, '$1$2')
  .replace(/`([^`\n]+)`/g, '$1')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

/** What to say aloud: short replies in full, long ones as an opening line. */
export function spokenText(reply, max = 300) {
  const plain = stripMarkdown(reply);
  if (plain.length <= max && !reply.includes('```')) return plain;
  let out = '';
  for (const s of plain.match(/[^.!?]+[.!?]+(?=\s|$)|.+$/g) ?? []) {
    if (out && out.length + s.length > max * 0.7) break;
    out += s;
    if (out.length > max) { out = out.slice(0, max).replace(/\s+\S*$/, '') + '.'; break; }
  }
  return `${out.trim()} The rest is on screen.`.trim();
}

export const refersToScreen = text =>
  /\b(my|the|this) (screen|display|monitor|window)\b|\b(look|looking) at (this|that|my)\b|\bwhat am i looking at\b|\bon[- ]screen\b/i.test(text);

/** The topic of “teach me …”, or null. */
export function teachTopic(text) {
  const m = String(text).trim().match(/^(?:(?:hey|ok|okay|so|please|next|now|can you|could you|will you|i want you to)[\s,.!]+)*teach me\s+(?:(?:about|on|more about|something about)\s+)?(.+?)[\s.!?]*$/is);
  return m && !/^(something|anything|stuff|more|now|please)$/i.test(m[1]) ? m[1] : null;
}

// ── Confirmation ────────────────────────────────────────────────────────────
export function parseConfirm(reply) {
  const m = reply.match(/^\s*CONFIRM:\s*([\s\S]+)/);
  return m ? m[1].trim() : null;
}
/** true / false for a clear yes or no; null when it's something else. */
export function yesNo(text) {
  const t = text.toLowerCase().replace(/[^\w\s']/g, '').trim();
  if (/\b(no|nope|don't|dont|cancel|stop|abort|never ?mind|negative)\b/.test(t)) return false;
  return /^(yes|yeah|yep|yup|sure|ok|okay|do it|go ahead|proceed|confirm|confirmed)( (please|sir|next|do it|go ahead|proceed|please proceed))*$/.test(t) ? true : null;
}

// ── Voice ───────────────────────────────────────────────────────────────────
/** Hands-free: the request after a leading "Next", "" for the bare name, null if not for us. */
export function wakeRequest(transcript) {
  const m = transcript.trim().match(/^(?:(?:hey|ok|okay)[\s,.]+)?next(?:([\s,.!?:;-]+)([\s\S]*))?$/i);
  if (!m) return null;
  const rest = (m[2] || '').trim();
  // "Next week I'm away" starts with the word, not the name; "Next, week..." has the pause.
  const justAWord = !/[,.!?:]/.test(m[1] || '')
    && /^(week|month|year|time|day|one|to|up|door|(mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(rest);
  return justAWord ? null : rest;
}

const words = s => s.toLowerCase().match(/[a-z0-9']+/g) ?? [];
/** The mic picking up our own voice: most words repeat, in order, what we just said. */
export function isEcho(heard, said) {
  const h = words(heard), s = words(said);
  if (h.length < 3 || !s.length) return false;
  let covered = 0;
  for (let i = 0; i < h.length;) {
    let best = 0;
    for (let j = 0; j < s.length; j++) {
      let k = 0;
      while (i + k < h.length && h[i + k] === s[j + k]) k++;
      if (k > best) best = k;
    }
    if (best >= 3) { covered += best; i += best; } else i++;
  }
  return covered / h.length >= 0.7;
}

const through = mic => {
  const name = (mic || '').replace(/^Default - /, '').replace(/ \((Built-in|Bluetooth|[0-9a-f:]+)\)$/i, '');
  return name ? ` through ${name}` : '';
};
/** Shown when a recording had no words in it: usually the wrong mic, so name the one in use. */
export const unheard = mic =>
  `I didn't catch any words${through(mic)}. To use another mic: System Settings → Sound → Input.`;
/** The same while always listening, where a pause is normal. */
export const stillHere = mic => `Still listening${through(mic)}. Say “Next” and your question.`;

/** How long an answer card stays up once everything has finished. */
export const cardMs = text => Math.min(12000, 3500 + text.length * 25);
