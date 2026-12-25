import { useState, useEffect, useCallback, useRef } from "react";
import { API } from "../api";

export function useResearch() {
  const [status,  setStatus]  = useState({ status: "idle" });
  const [results, setResults] = useState({ nodes: [] });
  const pollRef = useRef(null);
  const pollFnRef = useRef(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const poll = useCallback(async () => {
    try {
      const r = await fetch(`${API}/research/status`);
      if (!r.ok) return;
      const d = await r.json();
      setStatus(d);
      if (d.status === "active" && !pollRef.current) {
        pollRef.current = setInterval(() => pollFnRef.current?.(), 2000);
      } else if (d.status === "done" || d.status === "cancelled") {
        stopPolling();
        const r2 = await fetch(`${API}/research/results`);
        if (r2.ok) setResults(await r2.json());
      }
    } catch { /* backend offline — keep current status */ }
  }, [stopPolling]);

  useEffect(() => { pollFnRef.current = poll; }, [poll]);

  const start = useCallback(async (topic, maxDepth = 3) => {
    try {
      const r = await fetch(`${API}/research/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, max_depth: maxDepth }),
      });
      if (!r.ok) return;
      stopPolling();
      setResults({ nodes: [] });
      await poll();
      if (!pollRef.current) pollRef.current = setInterval(poll, 2000);
    } catch { /* backend offline */ }
  }, [poll, stopPolling]);

  const cancel = useCallback(async () => {
    try {
      await fetch(`${API}/research/cancel`, { method: "POST" });
    } catch { /* ignore */ }
    stopPolling();
    await poll();
  }, [poll, stopPolling]);

  useEffect(() => {
    const t = setTimeout(poll, 0);
    return () => { clearTimeout(t); stopPolling(); };
  }, [poll, stopPolling]);

  return { status, results, start, cancel };
}
