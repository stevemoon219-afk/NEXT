import { useState, useEffect, useCallback, useRef } from "react";
import { API } from "../api";

export function useResearch() {
  const [status,  setStatus]  = useState({ status: "idle" });
  const [results, setResults] = useState({ nodes: [] });
  const pollRef = useRef(null);

  const poll = useCallback(async () => {
    try {
      const r = await fetch(`${API}/research/status`);
      const d = await r.json();
      setStatus(d);
      if (d.status === "done" || d.status === "cancelled") {
        // Fetch full results once complete
        const r2 = await fetch(`${API}/research/results`);
        setResults(await r2.json());
        clearInterval(pollRef.current);
      }
    } catch {}
  }, []);

  const start = useCallback(async (topic, maxDepth = 3) => {
    try {
      await fetch(`${API}/research/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, max_depth: maxDepth }),
      });
      clearInterval(pollRef.current);
      pollRef.current = setInterval(poll, 2000);
    } catch {}
  }, [poll]);

  const cancel = useCallback(async () => {
    await fetch(`${API}/research/cancel`, { method: "POST" });
    clearInterval(pollRef.current);
    await poll();
  }, [poll]);

  useEffect(() => {
    poll();
    return () => clearInterval(pollRef.current);
  }, [poll]);

  return { status, results, start, cancel };
}
