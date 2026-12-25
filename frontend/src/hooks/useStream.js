import { useState, useRef, useCallback } from "react";

import { API } from "../api";

export function useStream() {
  const [streaming, setStreaming] = useState(false);
  const accRef = useRef("");
  const readerRef = useRef(null);

  const streamMessage = useCallback(async ({ message, intent, screens, onChunk, onDone, onError, onTool, onMedia, onThinking, onStart }) => {
    accRef.current = "";
    setStreaming(true);

    try {
      const res = await fetch(`${API}/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, intent, screens }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const reader = res.body.getReader();
      readerRef.current = reader;
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;

      while (true) {
        const { done, value } = await reader.read();
        // A reader can deliver its final bytes on the SAME read() call that reports
        // done:true (spec-legal, and common on this fetch stream) — process `value`
        // before checking `done`, or the closing SSE event gets silently dropped and
        // this misreports a clean finish as "stream ended early".
        if (value) {
          buffer += decoder.decode(value, { stream: !done });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? ""; // keep incomplete line

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            try {
              const data = JSON.parse(line.slice(6));
              if (data.type === "text") {
                accRef.current += data.text;
                onChunk?.(data.text, accRef.current);
              } else if (data.type === "thinking") {
                onThinking?.(data.text);
              } else if (data.type === "start") {
                onStart?.(data);
              } else if (data.type === "tool") {
                onTool?.(data);
              } else if (data.type === "media") {
                onMedia?.(data.url);
              } else if (data.type === "done") {
                finished = true;
                onDone?.(accRef.current, data);
              } else if (data.type === "error") {
                onError?.(data.error);
              }
            } catch { /* ignore malformed SSE line */ }
          }
        }
        if (done) { if (!finished) onError?.("stream ended early"); break; }
      }
    } catch (e) {
      onError?.(e.message);
    } finally {
      setStreaming(false);
      readerRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    readerRef.current?.cancel();
  }, []);

  return { streamMessage, streaming, accRef, cancel };
}
