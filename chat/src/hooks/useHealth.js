/**
 * useHealth — polls /health every 30 s and reports connection state.
 *
 * Returns:
 *   status  'checking' | 'ok' | 'unreachable' | 'unauthorized'
 *   latency  ms (last successful check)
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { healthCheck, getAuthToken, getBackendUrl } from '../api.js';

const INTERVAL_MS = 30_000;

function isLoopbackBackend() {
  try {
    const target = getBackendUrl() || window.location.origin;
    const host = new URL(target, window.location.origin).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function useHealth() {
  const [status,  setStatus]  = useState('checking');
  const [latency, setLatency] = useState(null);
  const timerRef = useRef(null);

  const check = useCallback(async () => {
    setStatus(prev => prev === 'ok' ? 'ok' : 'checking');
    const { ok, auth, latencyMs } = await healthCheck();

    if (!ok) {
      setStatus('unreachable');
      return;
    }

    // Backend exempts loopback requests (backend/main.py); only flag missing token remotely.
    if (auth && !isLoopbackBackend() && !getAuthToken()) {
      setStatus('unauthorized');
    } else {
      setStatus('ok');
      setLatency(latencyMs);
    }
  }, []);

  useEffect(() => {
    check();
    timerRef.current = setInterval(check, INTERVAL_MS);
    return () => clearInterval(timerRef.current);
  }, [check]);

  // Re-check immediately when the user changes backend URL or token
  const recheck = useCallback(() => {
    clearInterval(timerRef.current);
    check();
    timerRef.current = setInterval(check, INTERVAL_MS);
  }, [check]);

  return { status, latency, recheck };
}
