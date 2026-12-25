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
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="empty-glyph" aria-hidden="true">
            <path d="M5 19V5l9 9V5m0 0l5 5" />
          </svg>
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
