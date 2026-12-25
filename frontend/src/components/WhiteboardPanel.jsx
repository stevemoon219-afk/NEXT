import { useState, useEffect, useRef, useCallback } from "react";
import Prism from "prismjs";
import { T, FONT_UI, FONT_MONO, rgba } from "../theme";
import { Button, IconButton } from "./shell/ui";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-css";
import "prismjs/components/prism-python";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-jsx";

const LATEX_SYMBOLS = {
  "\\pm": "±", "\\mp": "∓", "\\times": "×", "\\cdot": "·", "\\div": "÷",
  "\\neq": "≠", "\\leq": "≤", "\\geq": "≥", "\\approx": "≈", "\\equiv": "≡",
  "\\to": "→", "\\rightarrow": "→", "\\leftarrow": "←", "\\Rightarrow": "⇒", "\\implies": "⇒",
  "\\iff": "⇔", "\\infty": "∞", "\\partial": "∂", "\\nabla": "∇",
  "\\sum": "∑", "\\prod": "∏", "\\int": "∫", "\\oint": "∮",
  "\\forall": "∀", "\\exists": "∃", "\\in": "∈", "\\notin": "∉", "\\subset": "⊂",
  "\\cup": "∪", "\\cap": "∩", "\\degree": "°", "\\dots": "…", "\\cdots": "⋯",
  "\\alpha": "α", "\\beta": "β", "\\gamma": "γ", "\\delta": "δ", "\\epsilon": "ε",
  "\\varepsilon": "ε", "\\zeta": "ζ", "\\eta": "η", "\\theta": "θ", "\\lambda": "λ",
  "\\mu": "μ", "\\nu": "ν", "\\xi": "ξ", "\\pi": "π", "\\rho": "ρ",
  "\\sigma": "σ", "\\tau": "τ", "\\phi": "φ", "\\varphi": "φ", "\\chi": "χ",
  "\\psi": "ψ", "\\omega": "ω",
  "\\Gamma": "Γ", "\\Delta": "Δ", "\\Theta": "Θ", "\\Lambda": "Λ",
  "\\Sigma": "Σ", "\\Phi": "Φ", "\\Psi": "Ψ", "\\Omega": "Ω",
};

function formatMathText(tex) {
  let out = tex.trim();
  // \frac{a}{b} -> (a)/(b)
  for (let i = 0; i < 3; i++) {
    out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)");
  }
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
  for (const [cmd, sym] of Object.entries(LATEX_SYMBOLS)) {
    out = out.split(cmd).join(sym);
  }
  out = out
    .replace(/\\left\s*/g, "")
    .replace(/\\right\s*/g, "")
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\\mathrm\{([^{}]*)\}/g, "$1")
    .replace(/\\mathbf\{([^{}]*)\}/g, "$1")
    .replace(/\^\{([^{}]+)\}/g, "^($1)")
    .replace(/_\{([^{}]+)\}/g, "_($1)");
  return out;
}

function parseBoardContent(text, displayType = "auto") {
  if (!text) return [];
  if (displayType === "code") {
    return [{ type: "code", lang: "text", code: text }];
  }
  if (displayType === "math") {
    return text.split("\n").filter(l => l.trim()).map(l => ({
      type: "math",
      text: formatMathText(l.replace(/^\$\$|\$\$$/g, "").replace(/^\$|\$$/g, "")),
    }));
  }

  const segments = [];
  const blockRe = /```(\w+)?\n?([\s\S]*?)```|\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]/g;
  let last = 0;
  let m;

  const pushProse = (chunk) => {
    const lines = chunk.split("\n").filter(l => l.trim());
    for (const line of lines) {
      const stepMatch = line.match(/^(\d+)\.\s+(.*)/);
      if (stepMatch) {
        segments.push({ type: "step", num: stepMatch[1], text: stepMatch[2] });
      } else if (line.startsWith("### ") || line.startsWith("## ") || line.startsWith("# ")) {
        segments.push({ type: "heading", text: line.replace(/^#{1,3}\s+/, "") });
      } else if (line.startsWith("**") && line.endsWith("**") && line.indexOf("**", 2) === line.length - 2) {
        segments.push({ type: "heading", text: line.slice(2, -2) });
      } else {
        segments.push({ type: "text", text: line });
      }
    }
  };

  while ((m = blockRe.exec(text)) !== null) {
    if (m.index > last) pushProse(text.slice(last, m.index));
    if (m[2] !== undefined) {
      segments.push({ type: "code", lang: m[1] || "text", code: m[2].trim() });
    } else {
      segments.push({ type: "math", text: formatMathText(m[3] ?? m[4] ?? "") });
    }
    last = blockRe.lastIndex;
  }
  if (last < text.length) pushProse(text.slice(last));
  return segments;
}

function renderInlineRich(text, dark) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\$[^$\n]+\$)/g);
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) {
      return <strong key={i} style={{ color: dark ? T.text : "#0f172a", fontWeight: 600 }}>{p.slice(2, -2)}</strong>;
    }
    if (p.startsWith("`") && p.endsWith("`")) {
      return (
        <code key={i} style={{
          fontFamily: FONT_MONO,
          fontSize: "0.86em",
          padding: "2px 6px",
          borderRadius: 5,
          background: dark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)",
          color: dark ? "#93c5fd" : "#1d4ed8",
        }}>{p.slice(1, -1)}</code>
      );
    }
    if (p.startsWith("$") && p.endsWith("$") && p.length > 2) {
      return (
        <span key={i} style={{
          fontFamily: "'Georgia', 'Times New Roman', serif",
          fontStyle: "italic",
          color: dark ? "#c4b5fd" : "#4338ca",
          padding: "0 2px",
        }}>{formatMathText(p.slice(1, -1))}</span>
      );
    }
    return <span key={i}>{p}</span>;
  });
}

export default function WhiteboardPanel({
  rawContent,
  taskName,
  displayType = "auto",
  streaming,
  onClose,
  onSwitchCanvas,
  onTutor,
  standalone = false,
}) {
  const [dark, setDark] = useState(true);
  const [charIndex, setCharIndex] = useState(0);
  const [copiedIdx, setCopiedIdx] = useState(-1);
  const [prevRaw, setPrevRaw] = useState(rawContent);
  const intervalRef = useRef(null);
  const containerRef = useRef(null);

  // Reset typewriter when content is replaced (not a streaming continuation).
  if (rawContent !== prevRaw) {
    const isContinuation = !!rawContent && !!prevRaw && rawContent.startsWith(prevRaw);
    setPrevRaw(rawContent);
    if (!rawContent || !isContinuation) setCharIndex(0);
  }

  // Sync to pop-out via BroadcastChannel
  useEffect(() => {
    if (!standalone && rawContent) {
      try {
        const ch = new BroadcastChannel("next-board");
        ch.postMessage({ rawContent, taskName, displayType });
        localStorage.setItem("next-board", JSON.stringify({ rawContent, taskName, displayType }));
        ch.close();
      } catch { /* channel unavailable */ }
    }
  }, [rawContent, taskName, displayType, standalone]);

  // Typewriter advance
  useEffect(() => {
    if (!rawContent) {
      clearInterval(intervalRef.current);
      return;
    }
    clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => {
      setCharIndex(prev => {
        if (prev >= rawContent.length) {
          clearInterval(intervalRef.current);
          return rawContent.length;
        }
        const next = Math.min(rawContent.length, prev + 4);
        if (next >= rawContent.length) clearInterval(intervalRef.current);
        return next;
      });
    }, 12);
    return () => clearInterval(intervalRef.current);
  }, [rawContent]);

  const displayed = rawContent ? rawContent.slice(0, charIndex) : "";

  // Scroll to bottom as text grows
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [displayed]);

  const handleReplay = useCallback(() => {
    if (!rawContent) return;
    setCharIndex(0);
    clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => {
      setCharIndex(prev => {
        const next = Math.min(rawContent.length, prev + 4);
        if (next >= rawContent.length) clearInterval(intervalRef.current);
        return next;
      });
    }, 12);
  }, [rawContent]);

  const handleSave = useCallback(() => {
    const blob = new Blob([rawContent || ""], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `next-board-${Date.now()}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [rawContent]);

  const bg = dark ? "#0a0d1a" : "#f8fafc";
  const textColor = dark ? T.text : "#1e293b";
  const subColor = dark ? T.textSub : "#475569";
  const mutedColor = dark ? T.textMuted : "#64748b";
  const borderColor = dark ? T.borderSub : "rgba(15,23,42,0.1)";
  const accent = dark ? T.blue : "#2563eb";
  const toolStyle = dark
    ? { padding: "5px 10px", fontSize: 12 }
    : { padding: "5px 10px", fontSize: 12, background: "rgba(15,23,42,0.06)", color: "#1e293b" };

  const segments = parseBoardContent(displayed, displayType);
  const isTyping = streaming || (rawContent && charIndex < rawContent.length);

  return (
    <div style={{
      display: "flex", flexDirection: "column", height: "100%",
      background: bg, fontFamily: FONT_UI,
      border: standalone ? "none" : `1px solid ${T.border}`,
      borderRadius: standalone ? 0 : T.radius, overflow: "hidden",
      transition: "background 0.25s",
    }}>
      {/* Header */}
      <div style={{
        flexShrink: 0, borderBottom: `1px solid ${borderColor}`,
        padding: "10px 10px 10px 16px",
        display: "flex", alignItems: "center", gap: 10,
      }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: textColor, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "40%" }}>
          {taskName || "Whiteboard"}
        </span>
        <div style={{ flex: 1 }} />
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          {onTutor && <Button onClick={onTutor} style={toolStyle}>Open in tutor</Button>}
          {onSwitchCanvas && <Button onClick={onSwitchCanvas} style={toolStyle}>Draw</Button>}
          <Button onClick={() => setDark(d => !d)} style={toolStyle}>{dark ? "Light" : "Dark"}</Button>
          <Button onClick={handleReplay} disabled={!rawContent} style={toolStyle}>Replay</Button>
          <Button onClick={handleSave} disabled={!rawContent} style={toolStyle}>Save</Button>
          {!standalone && (
            <>
              <Button onClick={() => window.open(`${import.meta.env.BASE_URL}board`, "_blank")} style={toolStyle}>Pop out</Button>
              <IconButton icon="close" title="Close" onClick={onClose}
                style={dark ? undefined : { color: "#475569" }} />
            </>
          )}
        </div>
      </div>

      {/* Board content */}
      <div ref={containerRef} style={{ flex: 1, overflowY: "auto", padding: "24px 28px" }}>
        <div style={{ maxWidth: 820, margin: "0 auto" }}>
          {segments.length === 0 && !streaming && (
            <div style={{ color: mutedColor, fontSize: 13.5, paddingTop: 12 }}>
              Ask NEXT to explain or walk through a topic, and the lesson appears here.
            </div>
          )}

          {segments.map((seg, i) => {
            if (seg.type === "math") {
              return (
                <div key={i} style={{
                  margin: "14px 0 18px", padding: "14px 20px", borderRadius: 12,
                  background: dark ? "rgba(79,140,255,0.08)" : "rgba(37,99,235,0.06)",
                  border: `1px solid ${borderColor}`,
                  fontFamily: "'Georgia', 'Times New Roman', serif",
                  fontSize: 20, lineHeight: 1.5, color: textColor, textAlign: "center",
                }}>{seg.text}</div>
              );
            }
            if (seg.type === "code") {
              const grammar = Prism.languages[seg.lang] || Prism.languages.markup;
              const html = grammar ? Prism.highlight(seg.code, grammar, seg.lang) : seg.code;
              return (
                <div key={i} style={{
                  margin: "14px 0 18px", borderRadius: 12,
                  background: dark ? "rgba(255,255,255,0.03)" : "#0f172a",
                  border: `1px solid ${borderColor}`, overflow: "hidden",
                }}>
                  <div style={{
                    display: "flex", justifyContent: "space-between", alignItems: "center",
                    padding: "6px 8px 6px 14px", borderBottom: "1px solid rgba(255,255,255,0.08)",
                  }}>
                    <span style={{ fontSize: 11.5, color: "rgba(202,213,242,0.7)", fontFamily: FONT_UI }}>{seg.lang}</span>
                    <Button onClick={() => { navigator.clipboard?.writeText(seg.code); setCopiedIdx(i); setTimeout(() => setCopiedIdx(c => (c === i ? -1 : c)), 1500); }}
                      style={{ padding: "4px 10px", fontSize: 11.5, background: "rgba(255,255,255,0.08)", color: "#ebf0fc" }}>
                      {copiedIdx === i ? "Copied" : "Copy"}
                    </Button>
                  </div>
                  <pre style={{
                    margin: 0, padding: "12px 14px", overflowX: "auto",
                    fontFamily: FONT_MONO, fontSize: 12.5, lineHeight: 1.6, color: "#e2e8f0",
                  }}>
                    <code dangerouslySetInnerHTML={{ __html: html }} />
                  </pre>
                </div>
              );
            }
            if (seg.type === "step") {
              return (
                <div key={i} style={{ display: "flex", gap: 14, marginBottom: 16, alignItems: "flex-start" }}>
                  <div style={{
                    flexShrink: 0, width: 26, height: 26, borderRadius: "50%", marginTop: 1,
                    background: rgba(accent, 0.16), color: accent,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 12.5, fontWeight: 600, fontVariantNumeric: "tabular-nums",
                  }}>{seg.num}</div>
                  <div style={{ fontSize: 15.5, lineHeight: 1.65, color: textColor }}>
                    {renderInlineRich(seg.text, dark)}
                  </div>
                </div>
              );
            }
            if (seg.type === "heading") {
              return (
                <h3 key={i} style={{
                  fontSize: 18, fontWeight: 600, color: textColor,
                  margin: `${i > 0 ? 22 : 0}px 0 10px`,
                  borderBottom: `1px solid ${borderColor}`, paddingBottom: 8,
                }}>{seg.text}</h3>
              );
            }
            return (
              <p key={i} style={{ fontSize: 15, lineHeight: 1.7, color: subColor, margin: "0 0 10px" }}>
                {renderInlineRich(seg.text, dark)}
              </p>
            );
          })}

          {streaming && (
            <div style={{ display: "flex", gap: 5, marginTop: 12 }}>
              {[0, 1, 2].map(i => (
                <div key={i} style={{
                  width: 6, height: 6, borderRadius: "50%", background: accent,
                  animation: `n-pulse 1s ${i * 0.2}s infinite`, opacity: 0.75,
                }} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom progress bar */}
      <div style={{ height: 2, background: dark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.06)", flexShrink: 0 }}>
        {isTyping && (
          <div style={{
            height: "100%", background: accent,
            width: rawContent ? `${Math.round((charIndex / rawContent.length) * 100)}%` : "0%",
            transition: "width 0.1s",
          }} />
        )}
      </div>
    </div>
  );
}
