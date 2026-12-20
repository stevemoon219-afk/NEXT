/**
 * useHealth — polls /health every 30 s and reports connection state.
 *
 * Returns:
 *   status  'checking' | 'ok' | 'unreachable' | 'unauthorized'
 *   latency  ms (last successful check)
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { healthCheck, getAuthToken } from '../api.js';

const INTERVAL_MS = 30_000;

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

    // Backend is reachable. If it requires a token and we don't have one, flag it.
    if (auth && !getAuthToken()) {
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
