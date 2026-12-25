import { useEffect, useRef, useState } from 'react';
import { fit } from './logic.js';

/** Any image file as JPEG base64, no larger than the model can use. */
export async function toJpeg(blob) {
  const img = await createImageBitmap(blob);
  const [w, h] = fit(img.width, img.height), c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  img.close();
  return c.toDataURL('image/jpeg', 0.86).split(',')[1];
}

/** A sheet to write or draw on. Black on white, so the model reads it like paper. */
export default function Pad({ onDone, onCancel }) {
  const ref = useRef(null), now = useRef(null), [strokes, setStrokes] = useState([]), [line, setLine] = useState(null);
  // Several moves can arrive before React draws once, so the stroke in progress lives in a ref.
  const at = e => { const r = ref.current.getBoundingClientRect(); return [(e.clientX - r.left) * 1200 / r.width, (e.clientY - r.top) * 800 / r.height]; };

  useEffect(() => {
    const g = ref.current.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 1200, 800);
    g.strokeStyle = '#111'; g.lineWidth = 4; g.lineCap = g.lineJoin = 'round';
    for (const s of line ? [...strokes, line] : strokes) {
      g.beginPath();
      g.moveTo(...s[0]);
      for (const p of s) g.lineTo(...p);
      g.stroke();
    }
  }, [strokes, line]);
  const samples = e => { const all = e.nativeEvent.getCoalescedEvents?.(); return all?.length ? all : [e]; };   // every point of a fast stroke
  const end = () => { const s = now.current; if (s) { now.current = null; setStrokes(all => [...all, s]); setLine(null); } };
  return (
    <div className="pad" role="dialog" aria-label="Draw your answer">
      <canvas ref={ref} width="1200" height="800"
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setLine(now.current = [at(e)]); }}
        onPointerMove={e => now.current && setLine(now.current = [...now.current, ...samples(e).map(at)])} onPointerUp={end} onPointerCancel={end} />
      <footer>
        <button onClick={() => setStrokes(s => s.slice(0, -1))} disabled={!strokes.length}>Undo</button>
        <button onClick={() => setStrokes([])} disabled={!strokes.length}>Clear</button>
        <i />
        <button onClick={onCancel}>Cancel</button>
        <button className="yes" disabled={!strokes.length} onClick={() => onDone(ref.current.toDataURL('image/jpeg', 0.86).split(',')[1])}>Attach</button>
      </footer>
    </div>
  );
}
