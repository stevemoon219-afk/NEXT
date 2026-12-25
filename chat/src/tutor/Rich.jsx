import { useLayoutEffect, useRef } from 'react';
import katex from 'katex';
import { blocks, inline, settled } from './logic.js';

/** KaTeX builds DOM nodes itself; model text never becomes HTML here. */
export function Tex({ tex, display = false }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    katex.render(tex, ref.current, { displayMode: display, trust: false, throwOnError: false, strict: 'ignore', maxExpand: 200, maxSize: 20 });
  }, [tex, display]);
  return <span ref={ref} className={display ? 'eq' : undefined} />;
}

export const Line = ({ text }) => inline(text).map((p, i) =>
  p.math !== undefined ? <Tex key={i} tex={p.math} />
    : p.code !== undefined ? <code key={i}>{p.code}</code>
      : p.bold !== undefined ? <strong key={i}><Line text={p.bold} /></strong>
        : p.em !== undefined ? <em key={i}><Line text={p.em} /></em>
          : <span key={i}>{p.text}</span>);

export default function Rich({ text, streaming = false }) {
  return blocks(streaming ? settled(text) : text).map((b, i) =>
    b.math !== undefined ? <div key={i} className="display"><Tex tex={b.math} display /></div>
      : b.code !== undefined ? <pre key={i}><code>{b.code}</code></pre>
        : <p key={i}><Line text={b.text} /></p>);
}
