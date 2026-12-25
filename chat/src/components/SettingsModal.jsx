/**
 * SettingsModal — backend URL, auth token, and TTS toggle.
 */
import { useState } from 'react';
import { getBackendUrl } from '../api.js';

export default function SettingsModal({ onClose, onSaved, ttsEnabled, onToggleTts }) {
  const [url,   setUrl]   = useState(localStorage.getItem('next_backend_url') || '');
  const [token, setToken] = useState(localStorage.getItem('next_auth_token')  || '');

  const save = () => {
    // Backend URL
    const trimUrl = url.trim();
    if (trimUrl) localStorage.setItem('next_backend_url', trimUrl);
    else         localStorage.removeItem('next_backend_url');

    // Auth token
    const trimTok = token.trim();
    if (trimTok) localStorage.setItem('next_auth_token', trimTok);
    else         localStorage.removeItem('next_auth_token');

    onSaved?.();   // trigger health recheck
    onClose();
  };

  const currentUrl = getBackendUrl() || window.location.origin;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal>
        <div className="modal-header">
          <span>Settings</span>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <div className="modal-body">

          {/* ── Backend URL ── */}
          <div className="setting-group">
            <label className="setting-label" htmlFor="s-url">Backend URL</label>
            <p className="setting-hint">
              Leave blank when on the same machine (Electron) or same network.
              On cellular, set to your Tailscale HTTPS hostname, e.g.
              <code>https://mymac.tail1234.ts.net</code>
            </p>
            <input
              id="s-url"
              className="setting-input"
              type="url"
              placeholder="https://mymac.tail1234.ts.net"
              value={url}
              onChange={e => setUrl(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck="false"
            />
            <p className="setting-active">Active: <code>{currentUrl}</code></p>
          </div>

          {/* ── Auth token ── */}
          <div className="setting-group">
            <label className="setting-label" htmlFor="s-token">Auth token</label>
            <p className="setting-hint">
              Find it in <code>~/Claude/next/backend/.env</code> under
              <code>NEXT_AUTH_TOKEN</code>. Required when accessing over Tailscale.
              Leave blank on the Mac itself (Electron).
            </p>
            <input
              id="s-token"
              className="setting-input"
              type="password"
              placeholder="paste token from .env"
              value={token}
              onChange={e => setToken(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck="false"
            />
          </div>

          {/* ── TTS toggle ── */}
          <div className="setting-group">
            <div className="setting-row">
              <div>
                <div className="setting-label">Voice output (TTS)</div>
                <p className="setting-hint">Speak assistant replies aloud.</p>
              </div>
              <button
                className={`toggle-btn ${ttsEnabled ? 'toggle-on' : ''}`}
                onClick={onToggleTts}
                aria-pressed={ttsEnabled}
              >
                {ttsEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

        </div>

        <div className="modal-footer">
          <button className="btn-primary" onClick={save}>Save</button>
          <button className="btn-ghost"   onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
