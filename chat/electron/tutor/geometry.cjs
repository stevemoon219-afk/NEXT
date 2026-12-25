'use strict';
/** Where the tutor window goes. Plain {x, y, width, height} in screen points; no Electron dependency. */
const SIZE = { width: 640, height: 720 }, MIN = { width: 480, height: 520 };
const GAP = 14, EDGE = 12;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));
const num = v => typeof v === 'number' && Number.isFinite(v);

/** tutor-state.json, with anything unusable replaced by its default. */
function readState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    width: num(s.width) ? Math.max(MIN.width, Math.round(s.width)) : SIZE.width,
    height: num(s.height) ? Math.max(MIN.height, Math.round(s.height)) : SIZE.height,
    x: num(s.x) && num(s.y) ? Math.round(s.x) : null,
    y: num(s.x) && num(s.y) ? Math.round(s.y) : null,
    pinned: s.pinned !== false,
  };
}

/** The saved place, moved back onto the display it is nearest to; the right side the first time. */
function restore(state, area) {
  const width = Math.min(state.width, area.width - 2 * EDGE), height = Math.min(state.height, area.height - 2 * EDGE);
  const x = state.x ?? area.x + area.width - width - 24, y = state.y ?? area.y + (area.height - height) / 2;
  return {
    x: Math.round(clamp(x, area.x, area.x + area.width - width)), y: Math.round(clamp(y, area.y, area.y + area.height - height)),
    width: Math.round(width), height: Math.round(height),
  };
}

/** Next to a target [x, y, w, h] without covering it: right, left, below, above. null when nothing fits. */
function beside([tx, ty, tw, th], state, area) {
  const width = Math.min(state.width, area.width - 2 * EDGE), height = Math.min(state.height, area.height - 2 * EDGE);
  const right = area.x + area.width - EDGE, bottom = area.y + area.height - EDGE, left = area.x + EDGE, top = area.y + EDGE;
  const midX = clamp(tx + tw / 2 - width / 2, left, right - width), midY = clamp(ty + th / 2 - height / 2, top, bottom - height);
  const spots = [[tx + tw + GAP, midY], [tx - GAP - width, midY], [midX, ty + th + GAP], [midX, ty - GAP - height]];
  const at = spots.find(([x, y]) => x >= left && x + width <= right && y >= top && y + height <= bottom);
  return at ? { x: Math.round(at[0]), y: Math.round(at[1]), width: Math.round(width), height: Math.round(height) } : null;
}

module.exports = { SIZE, MIN, readState, restore, beside };
