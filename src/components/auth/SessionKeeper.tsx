import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { extendSession, getSessionExpiry, reportSessionEnded } from '../../services/enterpriseApi';

/** Fired before the session ends so open forms can save what the user typed. */
export const FLUSH_EDITS_EVENT = 'ci-compass:flush-edits';

const RENEW_EVERY_MS = 10 * 60 * 1000; // renew at most every 10 min while the user is active
const WARN_BEFORE_MS = 5 * 60 * 1000; // show the prompt 5 min before the session ends
const TICK_MS = 15 * 1000;

const fmt = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Sliding 8-hour session: while the user is active the token is renewed in the background, so the
 * session ends 8 hours after the last activity (up to the server's maximum session length).
 * Five minutes before it ends, a prompt asks the user to stay signed in and tells open forms to save.
 */
export const SessionKeeper: React.FC = () => {
  const lastActivity = useRef(Date.now());
  const lastRenew = useRef(Date.now());
  const flushed = useRef(false);
  const [expMs, setExpMs] = useState<number | null>(() => (getSessionExpiry() || 0) * 1000 || null);
  const [now, setNow] = useState(Date.now());
  const [atMax, setAtMax] = useState(false);
  const [busy, setBusy] = useState(false);

  const renew = useCallback(async () => {
    const before = getSessionExpiry() || 0;
    try {
      setBusy(true);
      const r = await extendSession();
      lastRenew.current = Date.now();
      setExpMs(r.expiresAt * 1000);
      setAtMax(r.expiresAt <= before);
      flushed.current = false;
    } catch {
      // A refused renewal (signed out, maximum length) is handled by the session-ended path.
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const mark = () => (lastActivity.current = Date.now());
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, mark));
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => {
      const n = Date.now();
      setNow(n);
      const exp = (getSessionExpiry() || 0) * 1000;
      if (!exp) return;
      const remaining = exp - n;
      const warning = remaining <= WARN_BEFORE_MS;
      if (warning && !flushed.current) {
        flushed.current = true;
        window.dispatchEvent(new CustomEvent(FLUSH_EDITS_EVENT, { detail: { reason: 'session-expiring' } }));
      }
      if (remaining <= 0) {
        window.dispatchEvent(new CustomEvent(FLUSH_EDITS_EVENT, { detail: { reason: 'session-ended' } }));
        reportSessionEnded();
        return;
      }
      // Active since the last renewal and the prompt is not up: renew quietly.
      if (!warning && lastActivity.current > lastRenew.current && n - lastRenew.current >= RENEW_EVERY_MS && !atMax) {
        void renew();
      }
    }, TICK_MS);
    return () => window.clearInterval(t);
  }, [renew, atMax]);

  if (!expMs) return null;
  const remaining = expMs - now;
  if (remaining > WARN_BEFORE_MS) return null;

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40" role="presentation">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="session-expiry-title"
        className="ui-surface rounded-2xl p-6 w-full max-w-sm shadow-xl"
      >
        <div className="flex items-center gap-2 mb-2">
          <Clock className="w-5 h-5 text-[var(--color-action-primary)]" aria-hidden="true" />
          <h2 id="session-expiry-title" className="text-base font-bold text-[var(--color-text-primary)]">
            Your session ends in {fmt(remaining)}
          </h2>
        </div>
        <p className="text-xs text-[var(--color-text-secondary)] mb-4">
          {atMax
            ? 'You have reached the maximum session length. Your open edits are being saved; sign in again to continue.'
            : 'Your open edits are being saved. Stay signed in to keep working for another 8 hours.'}
        </p>
        {!atMax && (
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={() => void renew()}
            className="ui-btn-primary w-full py-2.5 px-4 rounded-lg font-semibold text-sm"
          >
            {busy ? 'Extending…' : 'Stay signed in'}
          </button>
        )}
      </div>
    </div>
  );
};
