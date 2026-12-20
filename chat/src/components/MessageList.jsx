import { useEffect, useRef } from 'react';
import MessageBubble from './MessageBubble.jsx';

export default function MessageList({ messages, onConfirm, onCancel }) {
  const bottomRef = useRef(null);
  const listRef   = useRef(null);

  // Auto-scroll to bottom whenever messages change
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  return (
    <div className="message-list" ref={listRef} aria-label="Conversation">

      {messages.length === 0 && (
        <div className="empty-state">
          <div className="empty-glyph">◈</div>
          <div className="empty-name">NEXT</div>
          <div className="empty-sub">Standing by, sir.</div>
        </div>
      )}

      {messages.map(msg => (
        <MessageBubble
          key={msg.id}
          message={msg}
          onConfirm={() => onConfirm(true)}
          onCancel={() => onCancel(false)}
        />
      ))}

      <div ref={bottomRef} style={{ height: 1 }} />
    </div>
  );
}
