/**
 * InputBar — fixed bottom input area.
 *
 * Layout: [ + ] [ textarea ] [ 🎤 ] [ ↑ ]
 *
 * Features:
 *  • Auto-growing textarea (up to ~5 lines)
 *  • Enter sends (Shift+Enter = newline)
 *  • Attachment strip shows above input; supports multiple files
 *  • Mic button: press-and-hold on desktop, tap to toggle on mobile
 *  • Full drag-and-drop on the bar
 */
import { useState, useRef, useCallback } from 'react';
import { useVoice } from '../hooks/useVoice.js';
import { uploadFile } from '../api.js';
import { uid } from '../utils.js';

const MAX_TEXTAREA_HEIGHT = 160; // px

export default function InputBar({ onSend, disabled }) {
  const [text,        setText]        = useState('');
  // attachments: Array<{ id, file, previewUrl, filename, uploading, notePath, analysis, error }>
  const [attachments, setAttachments] = useState([]);
  const textareaRef  = useRef(null);
  const fileInputRef = useRef(null);

  // Voice — interim shows in textarea; final auto-sends straight to NEXT
  const { isRecording, isTranscribing, startRecording, stopRecording, cancelRecording } = useVoice({
    onTranscript: (transcript, isFinal) => {
      if (isFinal) {
        setText('');
        if (transcript.trim()) {
          onSend(transcript.trim(), attachments);
          setAttachments([]);
        }
      } else {
        setText(transcript);
        if (textareaRef.current) autoResize(textareaRef.current);
      }
    },
  });

  // Auto-resize textarea
  const autoResize = el => {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT) + 'px';
  };

  const handleTextChange = e => {
    setText(e.target.value);
    autoResize(e.target);
  };

  const handleKeyDown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      doSend();
    }
  };

  const doSend = useCallback(async () => {
    const t = text.trim();
    if (!t && attachments.length === 0) return;
    if (attachments.some(a => a.uploading)) return; // wait for uploads

    await onSend(t, attachments);
    setText('');
    setAttachments([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.focus();
    }
  }, [text, attachments, onSend]);

  // Downscale an image to ≤1280px JPEG and return its base64 payload — this is what
  // NEXT actually looks at (the original still goes to the vault untouched).
  const toModelJpeg = file => new Promise(resolve => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });

  // Upload a single file object, adding it to the attachments array
  const handleFile = useCallback(async file => {
    if (!file) return;
    const id       = uid();
    const isImage  = file.type.startsWith('image/');
    const previewUrl = isImage ? URL.createObjectURL(file) : null;

    // Add placeholder
    setAttachments(prev => [...prev, { id, file, previewUrl, filename: file.name, uploading: true }]);

    try {
      const [result, b64] = await Promise.all([uploadFile(file), isImage ? toModelJpeg(file) : null]);
      setAttachments(prev => prev.map(a =>
        a.id === id
          ? { ...a, uploading: false, analysis: result.analysis, notePath: result.note_path, b64 }
          : a
      ));
    } catch (err) {
      setAttachments(prev => prev.map(a =>
        a.id === id ? { ...a, uploading: false, error: err.message } : a
      ));
    }
  }, []);

  // Handle FileList (multiple selection or drag-drop)
  const handleFiles = useCallback(fileList => {
    Array.from(fileList).forEach(f => handleFile(f));
  }, [handleFile]);

  // Drag-and-drop
  const onDrop = e => {
    e.preventDefault();
    if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
  };

  // Remove one attachment by id and free its preview URL
  const removeAttachment = useCallback(id => {
    setAttachments(prev => {
      const removed = prev.find(a => a.id === id);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter(a => a.id !== id);
    });
  }, []);

  // Mic — hold-to-record on mouse, tap-to-toggle on touch or keyboard
  const micHoldRef         = useRef(false);
  const lastPointerTypeRef = useRef('keyboard');

  const onMicPointerDown = e => {
    lastPointerTypeRef.current = e.pointerType;
    if (e.pointerType === 'touch') return;
    e.preventDefault();
    micHoldRef.current = true;
    if (!isRecording) startRecording();
  };
  const onMicPointerUp = e => {
    if (e.pointerType === 'touch') return;
    if (!micHoldRef.current) return;
    micHoldRef.current = false;
    if (isRecording) stopRecording();
  };
  const onMicClick = () => {
    if (lastPointerTypeRef.current === 'mouse') {
      lastPointerTypeRef.current = 'keyboard';
      return; // mouse hold already handled
    }
    isRecording ? stopRecording() : startRecording();
  };

  const micActive  = isRecording || isTranscribing;
  const anyUploading = attachments.some(a => a.uploading);
  const sendDisabled = disabled || anyUploading || (!text.trim() && attachments.length === 0);

  return (
    <div className="input-bar" onDrop={onDrop} onDragOver={e => e.preventDefault()}>

      {/* Attachment strip — horizontal scroll when many files */}
      {attachments.length > 0 && (
        <div className="attach-strip">
          {attachments.map(att => (
            <div key={att.id} className="attach-strip-inner">
              {att.previewUrl ? (
                <img src={att.previewUrl} alt={att.filename} className="attach-thumb" />
              ) : (
                <div className="attach-file-chip small">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                  <span className="attach-fname">{att.filename}</span>
                </div>
              )}

              <div className="attach-meta">
                {att.uploading && <span className="attach-status">Saving…</span>}
                {!att.uploading && att.notePath && (
                  <span className="attach-status saved">Saved</span>
                )}
                {!att.uploading && att.error && (
                  <span className="attach-status error">Failed</span>
                )}
              </div>

              <button
                className="attach-remove"
                onClick={() => removeAttachment(att.id)}
                aria-label="Remove attachment"
              >✕</button>
            </div>
          ))}
        </div>
      )}

      {/* Input row */}
      <div className="input-row">
        {/* Attach */}
        <button
          className="bar-btn attach-btn"
          onClick={() => fileInputRef.current?.click()}
          aria-label="Attach file"
          title="Attach"
        >
          <span className="bar-btn-icon">+</span>
        </button>

        {/* Hidden file input — multiple allowed */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/*,.pdf,.txt,.md,.csv,.json"
          style={{ display: 'none' }}
          onChange={e => {
            if (e.target.files?.length) handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Text field */}
        <textarea
          ref={textareaRef}
          className="input-field"
          value={text}
          onChange={handleTextChange}
          onKeyDown={handleKeyDown}
          placeholder={
            isTranscribing ? 'Transcribing…'
            : isRecording   ? 'Listening…'
            : 'Message NEXT…'
          }
          disabled={disabled}
          rows={1}
          aria-label="Message input"
        />

        {/* Cancel recording — redo without sending */}
        {isRecording && (
          <button
            className="bar-btn mic-cancel-btn"
            onClick={cancelRecording}
            aria-label="Cancel recording"
            title="Discard and redo"
          >
            <span className="bar-btn-icon">✕</span>
          </button>
        )}

        {/* Mic */}
        <button
          className={`bar-btn mic-btn ${micActive ? 'mic-active' : ''}`}
          onPointerDown={onMicPointerDown}
          onPointerUp={onMicPointerUp}
          onClick={onMicClick}
          aria-label={isRecording ? 'Stop recording' : 'Start recording'}
          title="Hold to speak"
        >
          {isTranscribing ? (
            <span className="bar-btn-icon mic-spin">…</span>
          ) : isRecording ? (
            <span className="bar-btn-icon mic-dot">●</span>
          ) : (
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" />
            </svg>
          )}
        </button>

        {/* Send */}
        <button
          className="bar-btn send-btn"
          onClick={doSend}
          disabled={sendDisabled}
          aria-label="Send message"
          title="Send (Enter)"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      </div>
    </div>
  );
}
