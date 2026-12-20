import { useState, useCallback } from "react";

const BUILD_KW = ["build","create","make","code","write","design","develop","generate","prototype","implement","scaffold","draft"];

// Teach phrases — checked as whole phrases with negative-form exclusions
const TEACH_PHRASES = [
  "explain", "teach me", "how does", "what is", "what are",
  "walk me through", "i don't understand", "help me understand",
  "what happens when", "why does", "how do i", "show me how",
];

// Negative contractions that would falsely match — e.g. "why doesn't" contains "why does"
const DEEP_PHRASES = ["think hard", "think deeply", "think it through", "deep dive", "deep think", "plan out", "work through", "reason through", "carefully analyze", "thoroughly"];

const TEACH_EXCLUSIONS = ["doesn't","don't","didn't","can't","won't","isn't","aren't","wasn't"];

export function detectIntent(text) {
  const t = text.toLowerCase();
  const isBuild = BUILD_KW.some(k => t.includes(k));
  const isTeach = TEACH_PHRASES.some(phrase => {
    if (!t.includes(phrase)) return false;
    // Check that the phrase isn't immediately followed by a negative contraction
    const after = t.slice(t.indexOf(phrase) + phrase.length);
    if (TEACH_EXCLUSIONS.some(neg => after.trimStart().startsWith(neg.slice(1)))) return false;
    return true;
  });
  if (DEEP_PHRASES.some(k => t.includes(k))) return "deep";
  if (isBuild && isTeach) return "split";
  if (isBuild) return "workspace";
  if (isTeach) return "teach";
  return "normal";
}

export function useMode() {
  const [mode, setMode] = useState("normal");
  const [taskName, setTaskName] = useState("");
  const [rawContent, setRawContent] = useState("");

  const resetMode = useCallback(() => {
    setMode("normal");
    setTaskName("");
    setRawContent("");
  }, []);

  const appendContent = useCallback((chunk) => {
    setRawContent(prev => prev + chunk);
  }, []);

  const startMode = useCallback((intent, task) => {
    setMode(intent === "normal" ? "normal" : intent);
    setTaskName(task.slice(0, 50));
    setRawContent("");
  }, []);

  return { mode, setMode, taskName, rawContent, resetMode, appendContent, startMode };
}
