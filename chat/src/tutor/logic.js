/** Pure helpers for the tutor page. */

export const MODES = {
  explain: 'Explain', derive: 'Derive', socratic: 'Socratic', practice: 'Practice', check: 'Check my work', teachback: 'Teach it back', debate: 'Debate',
};
export const STEPS = {
  goal: 'Goal', diagnose: 'Where you are', hook: 'Why it matters', teach: 'The idea', try: 'Your turn', respond: 'Feedback', transfer: 'New situation', close: 'Summary',
};

// ── Text with math, code and bold ───────────────────────────────────────────
/** Blocks: {code, lang} | {math} | {text}. Nothing here is ever treated as HTML. */
export function blocks(text) {
  const out = [], re = /```(\w*)[ \t]*\n?([\s\S]*?)(?:```|$)|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g;
  const prose = s => s.split(/\n\s*\n/).forEach(p => p.trim() && out.push({ text: p.trim() }));
  let last = 0, m;
  while ((m = re.exec(text)) && m[0]) {
    prose(text.slice(last, m.index));
    if (m[3] ?? m[4]) out.push({ math: (m[3] ?? m[4]).trim() });
    else if (m[2].trim()) out.push({ code: m[2].replace(/\n$/, ''), lang: m[1] });
    last = re.lastIndex;
  }
  prose(text.slice(last));
  return out;
}

/** Pieces of one line: {text} | {bold} | {em} | {code} | {math}. "$5 and $6" stays text. */
export function inline(text) {
  const out = [], re = /`([^`\n]+)`|\*\*([^*\n]+(?:\*[^*\n]+)*)\*\*|\$(?=[^\s$])([^$]*?[^\s$\\])\$(?!\d)|\\\((.+?)\\\)|(?<![\w*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\w*])/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ code: m[1] });
    else if (m[2] !== undefined) out.push({ bold: m[2] });
    else if (m[5] !== undefined) out.push({ em: m[5] });
    else out.push({ math: m[3] ?? m[4] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** While text streams in, hold back a formula that hasn't closed yet. */
export function settled(text) {
  const plain = text.replace(/```[\s\S]*?(```|$)|`[^`\n]*`/g, s => ' '.repeat(s.length));
  const marks = [...plain.matchAll(/\$\$|(?<!\\)\$/g)];
  let open = null;
  for (const m of marks) open = open === null ? m : open[0] === m[0] ? null : open;
  return open === null ? text : text.slice(0, open.index);
}

// ── What to show now ────────────────────────────────────────────────────────
/** One idea at a time: NEXT's last turn, and the answer it is about. */
export function current(lesson) {
  const turns = lesson.turns, i = turns.findLastIndex(t => t.who === 'next');
  return { turn: turns[i] || null, answer: turns[i - 1]?.who === 'steve' ? turns[i - 1] : null };
}

export const GRADES = { correct: 'Correct', partly: 'Partly right', wrong: 'Not right yet' };
export const KINDS = { hint: 'Hint', another_way: 'Another way', why: 'Why', recheck: 'Checked again', aside: 'About this step', paused: 'Paused' };

export function can(lesson) {
  const { step, waiting, asked } = lesson, live = waiting === 'answer' || waiting === 'continue';
  const taught = live && !['goal', 'diagnose', 'close'].includes(step);
  return { hint: waiting === 'answer' && asked !== 'diagnose', another_way: taught, why: taught, disagree: taught, quiz: live && !!lesson.goal, skip: live && !!lesson.goal };
}

/** The current step as the whiteboard's text format (frontend WhiteboardPanel). */
export function forBoard(lesson) {
  const { turn } = current(lesson);
  const q = turn?.question || lesson.question;
  return { rawContent: [turn?.say, q && `**Question**\n\n${q.text}`, ...(q?.choices || []).map((c, i) => `${i + 1}. ${c}`)].filter(Boolean).join('\n\n'), taskName: lesson.title, displayType: 'auto' };
}

// ── Diagrams ────────────────────────────────────────────────────────────────
/** Round tick positions inside [lo, hi]. */
export function ticks(lo, hi, about = 6) {
  const raw = (hi - lo) / about, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * mag).find(s => s >= raw * 0.999);
  const out = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) out.push(+(i * step).toPrecision(12));
  return out;
}
export const num = v => (Math.abs(v) >= 1e5 || (v && Math.abs(v) < 1e-3) ? v.toExponential(1) : String(+v.toPrecision(4))).replace('-', '−');

/** Where each force arrow ends, longest arrow = reach. Angles are counterclockwise from the right. */
export function arrows(forces, reach) {
  const most = Math.max(...forces.map(f => f.size), 1e-9);
  return forces.map(f => {
    const a = f.angle * Math.PI / 180, len = f.size ? Math.max(0.3, f.size / most) * reach : 0;
    return { ...f, x: Math.cos(a) * len, y: -Math.sin(a) * len, ux: Math.cos(a), uy: -Math.sin(a) };
  });
}

/** Longest side of a photo sent to the model. */
export const PHOTO = 1568;
export const fit = (w, h, most = PHOTO) => { const s = Math.min(1, most / Math.max(w, h)); return [Math.round(w * s), Math.round(h * s)]; };
