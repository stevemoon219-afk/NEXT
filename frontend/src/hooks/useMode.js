import { useState, useCallback } from "react";

const BUILD_RE = /\b(build|create|make|code|write|design|develop|generate|prototype|implement|scaffold|draft)\b/;

// Teach phrases — checked as whole phrases with negative-form exclusions
const TEACH_PHRASES = [
  "explain", "teach me", "how does", "what is", "what are",
  "walk me through", "i don't understand", "help me understand",
  "what happens when", "why does", "how do i", "show me how",
];

const DEEP_PHRASES = ["think hard", "think deeply", "think it through", "deep dive", "deep think", "plan out", "work through", "reason through", "carefully analyze", "thoroughly"];

const NEG_AFTER_RE = /^(?:n't|\s+not\b)/;

export function detectIntent(text) {
  const t = text.toLowerCase();
  const isBuild = BUILD_RE.test(t);
  const isTeach = TEACH_PHRASES.some(phrase => {
    const idx = t.indexOf(phrase);
    if (idx === -1) return false;
    // Check that the phrase isn't a negative form (e.g. "why doesn't", "how does not")
    if (NEG_AFTER_RE.test(t.slice(idx + phrase.length))) return false;
    // Ensure word boundary before the phrase
    if (idx > 0 && /[a-z0-9]/.test(t[idx - 1])) return false;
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
