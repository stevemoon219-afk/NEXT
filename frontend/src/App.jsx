import { BrowserRouter, Routes, Route } from "react-router-dom";
import Next from "./Next";
import WorkspacePage      from "./pages/WorkspacePage";
import BoardPage          from "./pages/BoardPage";
import MindMapPage        from "./pages/MindMapPage";
import InfiniteBoardPage  from "./pages/InfiniteBoardPage";

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Routes>
        <Route path="/"              element={<Next />} />
        <Route path="/workspace"     element={<WorkspacePage />} />
        <Route path="/board"         element={<BoardPage />} />
        <Route path="/mindmap"       element={<MindMapPage />} />
        <Route path="/infiniteboard" element={<InfiniteBoardPage />} />
      </Routes>
    </BrowserRouter>
  );
}
