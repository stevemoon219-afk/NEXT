import { useEffect, useState } from 'react';
import { answerApproval, getApprovals } from '../api.js';
import { reveal } from '../overlay/logic.js';

/** Actions waiting for Steve's OK, shown while a reply is running. High-risk ones can only be allowed on the Mac. */
export default function Approvals({ active }) {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!active) { setItems([]); setError(''); return; }
    let stop = false, timer;
    const poll = async () => {
      const next = await getApprovals().catch(() => []);
      if (stop) return;
      setItems(next);
      timer = setTimeout(poll, 1500);
    };
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [active]);

  const answer = async (id, allow) => {
    try {
      await answerApproval(id, allow);
      setError('');
      setItems(list => list.filter(i => i.id !== id));
    } catch (e) { setError(e.message); }
  };

  return items.map(i => (
    <div className="msg-wrap msg-confirm-wrap" key={i.id} role="alertdialog" aria-label={`Approval needed: ${i.title}`}>
      <div className="confirm-card">
        <div className="confirm-header">
          <span className="confirm-label">{i.tier >= 3 ? 'High risk' : 'Approval'}: {i.title} (Agent {i.agent})</span>
        </div>
        <pre className="approval-text">{reveal(i.text)}</pre>
        <p className="confirm-text">{i.can_approve ? i.reason : `${i.reason} This can only be allowed on the Mac.`}</p>
        {error && <p className="confirm-text" role="alert">{error}</p>}
        <div className="confirm-btns">
          {i.can_approve && <button className="btn-confirm-yes" onClick={() => answer(i.id, true)}>Allow once</button>}
          <button className="btn-confirm-no" onClick={() => answer(i.id, false)}>Don’t</button>
        </div>
      </div>
    </div>
  ));
}
