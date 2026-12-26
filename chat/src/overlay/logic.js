/** Pure helpers for the bubble page. */

// Characters that are invisible or reorder text could make a command look like a different one.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
export const reveal = text =>
  String(text ?? '').replace(HIDDEN, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function timeLeft(expires, now) {
  const s = Math.max(0, Math.ceil((expires - now) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`;
}

/** Approvals wait at least this long before “Allow once” works, so a click already on its way can't hit it. */
export const ARM_MS = 700;

// ── Placement (docs/overlay-spec.md section 5) ──────────────────────────────
export const GAP = 12, EDGE = 16;
const hits = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
const overlap = (a, b) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]))
  * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Where a bubble goes. Everything is [x, y, width, height] in window coordinates.
 * Right of the target, then left, below, above; the first that stays on the display and covers
 * neither the target nor anything in `avoid`. If none does, the nearest free space, joined to the
 * target by a line. `prefer` is the side it's on now, so it doesn't jump while its text grows.
 */
export function place({ target, size: [w, h], area, avoid = [], prefer }) {
  const left = area[0] + EDGE, top = area[1] + EDGE;
  const right = Math.max(left, area[0] + area[2] - EDGE - w), bottom = Math.max(top, area[1] + area[3] - EDGE - h);
  const free = (x, y) => !avoid.some(a => hits([x, y, w, h], a));
  if (!target) {                                  // nothing to point at: bottom centre, or the first free corner
    const spots = [[(left + right) / 2, bottom], [right, bottom], [left, bottom], [right, top], [left, top]];
    const [x, y] = spots.find(s => free(...s)) || spots[0];
    return { x, y, side: 'none' };
  }
  const [tx, ty, tw, th] = target;
  const cx = clamp(tx + tw / 2 - w / 2, left, right), cy = clamp(ty + th / 2 - h / 2, top, bottom);
  const sides = {
    right: [tx + tw + GAP, cy], left: [tx - GAP - w, cy], below: [cx, ty + th + GAP], above: [cx, ty - GAP - h],
  };
  const fits = ([x, y]) => x >= left && x <= right && y >= top && y <= bottom && free(x, y);
  // The tail has to reach: a clamped bubble can end up entirely past a target at the screen's edge.
  const touches = (side, [x, y]) => side === 'right' || side === 'left' ? y < ty + th && y + h > ty : x < tx + tw && x + w > tx;
  for (const side of [prefer, 'right', 'left', 'below', 'above']) {
    if (sides[side] && fits(sides[side]) && touches(side, sides[side])) return { x: sides[side][0], y: sides[side][1], side };
  }
  let best = null;
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
    const x = left + (right - left) * i / 8, y = top + (bottom - top) * j / 8, box = [x, y, w, h];
    const covered = overlap(box, target) + avoid.reduce((s, a) => s + overlap(box, a), 0) * 4;
    const cost = covered * 1000 + Math.hypot(x + w / 2 - tx - tw / 2, y + h / 2 - ty - th / 2);
    if (!best || cost < best.cost) best = { x, y, side: 'line', cost };
  }
  return { x: best.x, y: best.y, side: 'line' };
}

/** Distance of the tail along its edge, pointing at the middle of the target. */
export function tailAt(p, [w, h], [tx, ty, tw, th]) {
  return p.side === 'right' || p.side === 'left' ? clamp(ty + th / 2 - p.y, 20, h - 20) : clamp(tx + tw / 2 - p.x, 20, w - 20);
}
/** The connecting line, from the bubble's edge to the target's edge. */
export function lineFor(p, [w, h], [tx, ty, tw, th]) {
  const bx = p.x + w / 2, by = p.y + h / 2, cx = tx + tw / 2, cy = ty + th / 2;
  const edge = (ox, oy, hw, hh, dx, dy) => { const s = Math.min(hw / (Math.abs(dx) || 1e-6), hh / (Math.abs(dy) || 1e-6), 1); return [ox + dx * s, oy + dy * s]; };
  return [...edge(bx, by, w / 2, h / 2, cx - bx, cy - by), ...edge(cx, cy, tw / 2, th / 2, bx - cx, by - cy)];
}
/** The tutor window's tail: a wedge from its edge to the target. null when they overlap. */
export function wedge(box, target) {
  if (hits(box, target)) return null;
  const [x1, y1, x2, y2] = lineFor({ x: box[0], y: box[1] }, [box[2], box[3]], target);
  const d = Math.hypot(x2 - x1, y2 - y1) || 1, nx = -(y2 - y1) / d * 11, ny = (x2 - x1) / d * 11;
  return [[x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x2, y2]];
}
/** A rectangle from two corners, in any order. */
export const rectOf = (a, b) => [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
/** ["accounts.", "g00gle.com"]: what comes before the part that says who owns the page. */
export const splitSite = (host, site) => (site && host?.endsWith(site) ? [host.slice(0, host.length - site.length), site] : ['', host || '']);
