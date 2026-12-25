import { useState, useEffect } from "react";
import MiniHeader from "../components/MiniHeader";
import WorkspacePanel from "../components/WorkspacePanel";

export default function WorkspacePage() {
  const [data, setData] = useState(() => {
    try {
      const saved = localStorage.getItem("next-workspace");
      return saved ? JSON.parse(saved) : { rawContent: "", taskName: "" };
    } catch {
      return { rawContent: "", taskName: "" };
    }
  });

  useEffect(() => {
    const ch = new BroadcastChannel("next-workspace");
    ch.onmessage = e => setData(e.data);
    return () => ch.close();
  }, []);

  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column", background: "#060913" }}>
      <MiniHeader title="Content" />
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
