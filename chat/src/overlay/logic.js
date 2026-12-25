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
