import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RotateCw } from 'lucide-react';
import {
  AutosaveController,
  AutosaveOptions,
  AutosaveSnapshot,
} from '../../services/autosave';

export interface UseAutosaveArgs<T extends Record<string, unknown>> extends AutosaveOptions<T> {
  /** Id of the record the form shows, or null for a new record. Read when resetKey changes. */
  recordId: string | null;
  /** Change this to start over with another record (or a fresh new one). Pending edits of the
   * previous one are saved first. */
  resetKey: string;
  /** False when the user may not edit: nothing is saved. */
  enabled?: boolean;
}

export interface UseAutosaveResult extends AutosaveSnapshot {
  flush: () => Promise<void>;
  retry: () => void;
}

const EMPTY: AutosaveSnapshot = { state: 'idle', recordId: null, error: null, fieldErrors: {}, lastSavedAt: null };

/**
 * Saves `values` automatically (see services/autosave.ts). Call it with the form's current values
 * on every render; it sends only what changed, after a short pause.
 */
export function useAutosave<T extends Record<string, unknown>>(values: T, args: UseAutosaveArgs<T>): UseAutosaveResult {
  const { recordId, resetKey, enabled = true, ...opts } = args;
  const ctrlRef = useRef<AutosaveController<T> | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const recordIdRef = useRef(recordId);
  recordIdRef.current = recordId;
  const [snap, setSnap] = useState<AutosaveSnapshot>({ ...EMPTY, recordId });

  useEffect(() => {
    if (!enabled) {
      setSnap({ ...EMPTY, recordId: recordIdRef.current });
      return;
    }
    const c = new AutosaveController<T>(
      {
        ...optsRef.current,
        // Always call the newest callbacks.
        create: optsRef.current.create ? (v, k) => optsRef.current.create!(v, k) : undefined,
        update: (id, p) => optsRef.current.update(id, p),
        canCreate: (v) => (optsRef.current.canCreate ? optsRef.current.canCreate(v) : true),
        onSaved: (id, kind) => optsRef.current.onSaved?.(id, kind),
        normalise: optsRef.current.normalise ? (v) => optsRef.current.normalise!(v) : undefined,
      },
      { recordId: recordIdRef.current, values: valuesRef.current },
    );
    ctrlRef.current = c;
    setSnap(c.getSnapshot());
    const unsub = c.subscribe(setSnap);
    return () => {
      unsub();
      if (ctrlRef.current === c) ctrlRef.current = null;
      // Leaving the form (closing a modal, switching record or page) keeps the edits: save them.
      void c.flush().finally(() => c.dispose());
    };
  }, [resetKey, enabled]);

  const valuesKey = JSON.stringify(values);
  useEffect(() => {
    ctrlRef.current?.change(valuesRef.current);
  }, [valuesKey, resetKey, enabled]);

  return {
    ...snap,
    flush: () => ctrlRef.current?.flush() ?? Promise.resolve(),
    retry: () => ctrlRef.current?.retry(),
  };
}

/** Small "Saving… / Saved / Not saved" line for a form header. */
export const AutosaveStatus: React.FC<{
  status: UseAutosaveResult;
  /** Shown while a new record cannot be created yet, e.g. "Enter a title to create the risk". */
  idleHint?: string;
  className?: string;
}> = ({ status, idleHint, className = '' }) => {
  const base = `inline-flex items-center gap-1.5 text-[11px] font-medium ${className}`;
  switch (status.state) {
    case 'pending':
    case 'saving':
      return (
        <span className={`${base} text-[var(--color-text-secondary)]`} role="status" aria-live="polite">
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          Saving…
        </span>
      );
    case 'saved':
      return (
        <span className={`${base} text-[var(--color-success-text)]`} role="status" aria-live="polite">
          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
          All changes saved
        </span>
      );
    case 'retrying':
      return (
        <span className={`${base} text-[var(--color-warning-text)]`} role="status" aria-live="polite" title={status.error || ''}>
          <RotateCw className="w-3 h-3 animate-spin" aria-hidden="true" />
          Connection problem, retrying…
        </span>
      );
    case 'invalid':
      return (
        <span className={`${base} text-[var(--color-danger-text)]`} role="alert">
          <AlertCircle className="w-3 h-3" aria-hidden="true" />
          {status.error || 'Not saved: check the highlighted field'}
        </span>
      );
    case 'error':
      return (
        <span className={`${base} text-[var(--color-danger-text)]`} role="alert">
          <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Not saved: {status.error}</span>
          <button type="button" onClick={status.retry} className="underline font-semibold ml-1">
            Retry
          </button>
        </span>
      );
    default:
      return idleHint ? (
        <span className={`${base} text-[var(--color-text-secondary)]`}>{idleHint}</span>
      ) : (
        <span className={`${base} text-[var(--color-text-secondary)]`}>Changes save automatically</span>
      );
  }
};

/** Inline message under an input for a field the server rejected. */
export const FieldError: React.FC<{ status: UseAutosaveResult; field: string }> = ({ status, field }) => {
  const msg = status.fieldErrors[field];
  if (!msg) return null;
  return (
    <p className="mt-1 text-[11px] text-[var(--color-danger-text)]" role="alert">
      {msg}
    </p>
  );
};

/** Class to add to an input whose value the server rejected. */
export function fieldErrorClass(status: UseAutosaveResult, field: string): string {
  return status.fieldErrors[field] ? ' ring-1 ring-[var(--color-danger-text)]' : '';
}

/**
 * Wraps a refresh callback so many autosaves in a row cause one reload (at most one per `ms`, with
 * a trailing call), instead of reloading the whole workspace after every keystroke pause.
 */
export function useThrottledRefresh(refresh: () => Promise<void> | void, ms = 1500): () => void {
  const fnRef = useRef(refresh);
  fnRef.current = refresh;
  const state = useRef<{ last: number; timer: ReturnType<typeof setTimeout> | null }>({ last: 0, timer: null });
  useEffect(
    () => () => {
      // Run a pending refresh when the form goes away, so lists show the last save.
      if (state.current.timer) {
        clearTimeout(state.current.timer);
        state.current.timer = null;
        void Promise.resolve(fnRef.current()).catch(() => undefined);
      }
    },
    [],
  );
  return () => {
    const s = state.current;
    if (s.timer) return;
    const wait = Math.max(0, s.last + ms - Date.now());
    s.timer = setTimeout(() => {
      s.timer = null;
      s.last = Date.now();
      void Promise.resolve(fnRef.current()).catch((err) => console.error('refresh after autosave failed:', err));
    }, wait);
  };
}
