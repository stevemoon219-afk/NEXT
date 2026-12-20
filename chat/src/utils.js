/**
 * Shared utilities — mirrors the HUD's module-level helpers.
 * Keep in sync with Next.jsx cleanForSpeech if either changes.
 */

/** Strip markdown so text reads cleanly when spoken by TTS. */
export function cleanForSpeech(text) {
  return text
    .replace(/```[\s\S]*?```/g, 'code block.')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Lightweight unique-ish id (no dep needed). */
let _id = 0;
export const uid = () => `${Date.now()}-${++_id}`;

/** Format a Date as "Jun 7, 10:42 AM" */
export function fmtTime(d = new Date()) {
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

/**
 * Sentence-buffered streaming speech helper (adapted from Nexus).
 * Holds back until CONFIRM: gates are ruled out and pauses inside code fences.
 */
export function createSentenceBuffer() {
  let raw = '';
  let spokenUpTo = 0;
  let suppressed = false;

  const splitComplete = (text) => {
    const parts = text.split(/(?<=[.!?])\s+/);
    if (parts.length <= 1) return { sentences: [], tail: text };
    return { sentences: parts.slice(0, -1), tail: parts[parts.length - 1] };
  };

  return {
    push(chunk) {
      raw += chunk;
      if (suppressed) return [];
      if (raw.length < 9 && !raw.includes('\n')) return [];
      if (raw.trimStart().startsWith('CONFIRM:')) {
        suppressed = true;
        return [];
      }
      const fenceCount = (raw.match(/```/g) || []).length;
      if (fenceCount % 2 === 1) return [];

      const slice = raw.slice(spokenUpTo);
      const { sentences, tail } = splitComplete(slice);
      if (!sentences.length) return [];

      spokenUpTo = raw.length - tail.length;
      return sentences.map(cleanForSpeech).filter(Boolean);
    },

    flush() {
      if (suppressed) return [];
      const rem = cleanForSpeech(raw.slice(spokenUpTo));
      spokenUpTo = raw.length;
      return rem ? [rem] : [];
    },

    isSuppressed: () => suppressed,
  };
}
