import { useState, useEffect, useMemo, useRef } from "react";
import Prism from "prismjs";
import { T, FONT_UI, FONT_MONO, rgba } from "../theme";
import { Button, IconButton } from "./shell/ui";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-css";
import "prismjs/components/prism-python";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-jsx";

const PRISM_THEME = `
.token.keyword { color: #c084fc; }
.token.string { color: #86efac; }
.token.comment { color: rgba(180,195,235,0.4); font-style: italic; }
.token.function { color: #38bdf8; }
.token.number { color: #fb923c; }
.token.operator { color: #f0abfc; }
.token.tag { color: #f87171; }
.token.attr-name { color: #fbbf24; }
.token.attr-value { color: #86efac; }
.token.punctuation { color: rgba(200,210,240,0.55); }
.token.class-name { color: #67e8f9; }
.token.property { color: #38bdf8; }
`;

function parseCodeBlocks(text) {
  const blocks = [];
  const re = /```(\w+)?\n?([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    blocks.push({ lang: m[1] || "text", code: m[2].trim() });
  }
  return blocks;
}

function buildPreviewHtml(blocks) {
  const html = blocks.find(b => ["html", "html5", "markup"].includes(b.lang));
  const css = blocks.find(b => b.lang === "css");
  const js = blocks.find(b => ["javascript", "js"].includes(b.lang));
  const jsx = blocks.find(b => ["jsx", "react"].includes(b.lang));

  if (jsx) {
    return `<!DOCTYPE html><html><head>
<script src="https://unpkg.com/react@18/umd/react.development.js"></script>
<script src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
<script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
<style>body{margin:0;background:#060913;color:#ebf0fc;font-family:Inter,system-ui,sans-serif}</style>
</head><body><div id="root"></div>
<script type="text/babel">
${jsx.code}
const el = typeof App!=='undefined' ? React.createElement(App) : React.createElement('div',null,'Rendered');
ReactDOM.createRoot(document.getElementById('root')).render(el);
</script></body></html>`;
  }

  if (html) {
    let doc = html.code;
    if (css && !doc.includes("<style>")) doc = `<style>${css.code}</style>\n` + doc;
    if (js && !doc.includes("<script>")) doc += `\n<script>${js.code}</script>`;
    if (!doc.includes("<!DOCTYPE")) doc = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0">${doc}</body></html>`;
    return doc;
  }

  if (css) {
    return `<!DOCTYPE html><html><head><style>body{margin:0;background:#030817}${css.code}</style></head><body><div class="demo"></div></body></html>`;
  }

  return null;
}

function CodeView({ blocks, rawContent }) {
  const [copied, setCopied] = useState(-1);

  // Prose fallback — when content was routed here but contains no code blocks
  if (blocks.length === 0 && rawContent) {
    return (
      <div style={{ height: "100%", overflowY: "auto", padding: "20px 24px" }}>
        <div style={{ maxWidth: 760, fontSize: 14, lineHeight: 1.7, color: T.text, fontFamily: FONT_UI, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{rawContent}</div>
      </div>
    );
  }

  return (
    <div style={{ height: "100%", overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
      <style>{PRISM_THEME}</style>
      {blocks.map((b, i) => {
        const grammar = Prism.languages[b.lang] || Prism.languages.markup;
        const html = grammar ? Prism.highlight(b.code, grammar, b.lang) : b.code;
        return (
          <div key={i} style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${T.border}`, borderRadius: 12, overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 8px 6px 14px", borderBottom: `1px solid ${T.borderSub}` }}>
              <span style={{ fontSize: 11.5, color: T.textSub, fontFamily: FONT_UI }}>{b.lang}</span>
              <Button onClick={() => { navigator.clipboard.writeText(b.code); setCopied(i); setTimeout(() => setCopied(-1), 1500); }} style={{ padding: "4px 10px", fontSize: 11.5 }}>{copied === i ? "Copied" : "Copy"}</Button>
            </div>
            <pre style={{ margin: 0, padding: "12px 14px", overflowX: "auto", fontSize: 12, lineHeight: 1.65, fontFamily: FONT_MONO, color: "rgba(220,228,250,0.9)" }}>
              <code dangerouslySetInnerHTML={{ __html: html }} />
            </pre>
          </div>
        );
      })}
      {blocks.length === 0 && <div style={{ fontSize: 13, color: T.textMuted, padding: 12, fontFamily: FONT_UI }}>Waiting for code…</div>}
    </div>
  );
}

const Tab = ({ id, label, tab, setTab }) => (
  <button onClick={() => setTab(id)} aria-pressed={tab === id} style={{ padding: "5px 12px", borderRadius: 8, border: "none", cursor: "pointer", fontFamily: FONT_UI, fontSize: 12.5,
    background: tab === id ? "rgba(255,255,255,0.08)" : "transparent", color: tab === id ? T.text : T.textSub }}>{label}</button>
);

export default function WorkspacePanel({ rawContent, taskName, streaming, onClose, standalone = false, doc = null }) {
  const [tabOverride, setTabOverride] = useState(null);
  const [progress, setProgress] = useState(0);
  const progressRef = useRef(null);

  const blocks = useMemo(() => parseCodeBlocks(rawContent), [rawContent]);
  const previewHtml = useMemo(() => buildPreviewHtml(blocks), [blocks]);
  const defaultTab = !rawContent ? "preview" : previewHtml ? "preview" : "code";
  const tab = tabOverride ?? defaultTab;
  const setTab = id => setTabOverride(id);

  // Reset manual tab override when a new empty session starts
  const [lastHasPreview, setLastHasPreview] = useState(!!previewHtml);
  if (!!previewHtml !== lastHasPreview) {
    setLastHasPreview(!!previewHtml);
    setTabOverride(null);
  }

  // Animate progress bar while streaming
  useEffect(() => {
    if (!streaming) {
      clearInterval(progressRef.current);
      return;
    }
    let cur = 8;
    progressRef.current = setInterval(() => {
      cur = Math.min(cur + 1.8, 92);
      setProgress(cur);
    }, 120);
    return () => clearInterval(progressRef.current);
  }, [streaming]);

  // Sync to pop-out via BroadcastChannel
  useEffect(() => {
    if (!standalone && rawContent) {
      try {
        const ch = new BroadcastChannel("next-workspace");
        ch.postMessage({ rawContent, taskName });
        localStorage.setItem("next-workspace", JSON.stringify({ rawContent, taskName }));
        ch.close();
      } catch { /* storage/channel unavailable */ }
    }
  }, [rawContent, taskName, standalone]);

  return (
    <div style={{
      display: "flex", flexDirection: "column", height: "100%", fontFamily: FONT_UI, overflow: "hidden",
      background: "#0a0d1a", border: standalone ? "none" : `1px solid ${T.border}`, borderRadius: standalone ? 0 : T.radius,
    }}>
      <div style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 10, padding: "10px 10px 10px 16px", borderBottom: `1px solid ${T.borderSub}`, position: "relative" }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: T.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: doc ? undefined : "40%" }}>{taskName || "Workspace"}</span>
        {!doc && <div style={{ display: "flex", gap: 2, marginLeft: 8 }}><Tab id="preview" label="Preview" tab={tab} setTab={setTab} /><Tab id="code" label="Code" tab={tab} setTab={setTab} /></div>}
        <div style={{ flex: 1 }} />
        {!standalone && (
          <>
            {!doc && <Button onClick={() => window.open(`${import.meta.env.BASE_URL}workspace`, "_blank")} style={{ padding: "5px 11px", fontSize: 12 }}>Pop out</Button>}
            <IconButton icon="close" title="Close" onClick={onClose} />
          </>
        )}
        {streaming && (
          <div style={{ position: "absolute", left: 0, right: 0, bottom: -1, height: 2 }}>
            <div style={{ height: "100%", background: rgba(T.green, 0.8), width: `${progress}%`, transition: "width 0.3s" }} />
          </div>
        )}
      </div>

      <div style={{ flex: 1, overflow: "hidden" }}>
        {doc}
        {!doc && tab === "preview" && (
          previewHtml ? (
            <iframe srcDoc={previewHtml} sandbox="allow-scripts" style={{ width: "100%", height: "100%", border: "none", background: "#fff" }} title="preview" />
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", fontSize: 13.5, color: T.textMuted, textAlign: "center", padding: 24 }}>
              {streaming ? "Building…" : blocks.length > 0 ? "Nothing to preview. Open the Code tab." : "Ask NEXT to build something, like \u201cbuild me a timer\u201d, and it shows up here."}
            </div>
          )
        )}
        {!doc && tab === "code" && <CodeView blocks={blocks} rawContent={rawContent} />}
      </div>
    </div>
  );
}
