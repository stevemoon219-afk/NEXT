import { useState, useEffect } from "react";
import MiniHeader from "../components/MiniHeader";
import WorkspacePanel from "../components/WorkspacePanel";

export default function WorkspacePage() {
  const [data, setData] = useState({ rawContent: "", taskName: "" });

  useEffect(() => {
    // Seed from localStorage written by the main window
    try {
      const saved = localStorage.getItem("next-workspace");
      if (saved) setData(JSON.parse(saved));
    } catch {}

    // Live updates from main window
    const ch = new BroadcastChannel("next-workspace");
    ch.onmessage = e => setData(e.data);
    return () => ch.close();
  }, []);

  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column", background: "#030817" }}>
      <MiniHeader title="workspace" />
      <div style={{ flex: 1, overflow: "hidden" }}>
        <WorkspacePanel
          rawContent={data.rawContent}
          taskName={data.taskName}
          streaming={false}
          standalone
        />
      </div>
    </div>
  );
}
