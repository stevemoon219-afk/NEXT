import { useState, useEffect, useCallback } from "react";
import { API } from "../api";

export function useSchedule() {
  const [blocks, setBlocks]     = useState([]);
  const [conflicts, setConflicts] = useState([]);
  const [loading, setLoading]   = useState(false);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch(`${API}/schedule`);
      if (!r.ok) return;
      const d = await r.json();
      setBlocks(d.blocks || []);
      setConflicts(d.conflicts || []);
    } catch { /* backend offline */ }
  }, []);

  useEffect(() => {
    const t = setTimeout(refresh, 0);
    return () => clearTimeout(t);
  }, [refresh]);

  const addBlock = useCallback(async (label, start, end, category = "task") => {
    setLoading(true);
    try {
      const r = await fetch(`${API}/schedule/block`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, start, end, category }),
      });
      const d = await r.json();
      await refresh();
      return d;
    } finally { setLoading(false); }
  }, [refresh]);

  const removeBlock = useCallback(async (id) => {
    await fetch(`${API}/schedule/block/${encodeURIComponent(id)}`, { method: "DELETE" });
    await refresh();
  }, [refresh]);

  const clearDay = useCallback(async () => {
    await fetch(`${API}/schedule`, { method: "DELETE" });
    setBlocks([]); setConflicts([]);
  }, []);

  return { blocks, conflicts, loading, refresh, addBlock, removeBlock, clearDay };
}
