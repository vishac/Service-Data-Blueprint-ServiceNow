/**
 * Form autosave: every change a user makes to a form is written to the database on its own,
 * with no Save / Discard step. Entering correct data is the user's responsibility; the server still
 * validates every write and rejects what is malformed or not allowed.
 *
 * One AutosaveController belongs to one form showing one record (or one new record):
 *
 *  - change(values) records the form's current values and schedules a save after a short pause
 *    (debounce), so typing does not send a request per key.
 *  - Only the fields that differ from what was last saved are sent (PATCH), so two people editing
 *    different fields of the same record do not overwrite each other.
 *  - Saves for one form run one at a time, in order. Edits made while a save is running are sent
 *    right after it, never in parallel, so the server never sees an older value after a newer one.
 *  - A new record is created once (POST with an Idempotency-Key) as soon as its required fields are
 *    filled in and every later change updates that record. A retried POST returns the record the
 *    first one made, so a lost response cannot create a duplicate.
 *  - Network errors, 5xx, 429 and storage conflicts (409 without a field) are retried with backoff.
 *    A validation error (400/409/422 naming a field) is shown next to the field and not retried
 *    until the value changes. 401/403/404 stop and show the message.
 *  - flushAllAutosaves() saves every pending change right away; the app calls it when the page is
 *    being hidden or closed and before it switches views, so leaving a page does not lose edits.
 */

export type AutosaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'retrying' | 'invalid' | 'error';

export interface AutosaveSnapshot {
  state: AutosaveState;
  recordId: string | null;
  /** Message for the whole form (network, permission, conflict). */
  error: string | null;
  /** Server validation messages by field name. */
  fieldErrors: Record<string, string>;
  lastSavedAt: number | null;
}

export interface AutosaveError {
  message: string;
  status?: number;
  field?: string | null;
}

export interface AutosaveOptions<T extends Record<string, unknown>> {
  /** Creates the record; must return its id. Omit for forms that only edit an existing record. */
  create?: (values: T, idempotencyKey: string) => Promise<{ id: string }>;
  /** Saves the changed fields of an existing record. */
  update: (id: string, patch: Partial<T>) => Promise<unknown>;
  /** For a new record: true once the required fields are filled in. Defaults to always true. */
  canCreate?: (values: T) => boolean;
  /** Called after each successful write, e.g. to refresh lists. */
  onSaved?: (recordId: string, kind: 'create' | 'update') => void;
  debounceMs?: number;
  /** Retry delays for transient failures; after the last one the form shows an error. */
  retryDelaysMs?: number[];
  /** Fields compared with a custom normaliser (e.g. trim) before deciding they changed. */
  normalise?: (values: T) => T;
}

const DEFAULT_DEBOUNCE_MS = 900;
const DEFAULT_RETRY_DELAYS = [1000, 3000, 8000, 20000];

const registry = new Set<AutosaveController<any>>();

function newIdempotencyKey(): string {
  const c: any = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function classifyError(err: unknown): { kind: 'retry' | 'field' | 'fatal'; message: string; field: string | null } {
  const e = err as AutosaveError & Error;
  const status = typeof e?.status === 'number' ? e.status : 0;
  const message = e?.message || String(err);
  const field = typeof e?.field === 'string' && e.field ? e.field : null;
  if (status === 0 || status >= 500 || status === 429 || status === 408) return { kind: 'retry', message, field: null };
  // 409 with a field is a uniqueness/validation conflict (e.g. a code already in use). 409 without a
  // field is the storage layer's "changed by another request": the change is a field-level PATCH, so
  // sending it again after the other write is safe.
  if (status === 409 && !field) return { kind: 'retry', message, field: null };
  if (status === 400 || status === 409 || status === 422) return { kind: 'field', message, field };
  if (status === 401) return { kind: 'fatal', message: 'Your session has ended. Sign in again; your last changes were not saved.', field: null };
  return { kind: 'fatal', message, field };
}

export class AutosaveController<T extends Record<string, unknown>> {
  private opts: AutosaveOptions<T>;
  private values: T;
  /** Values the server has; null for a record that does not exist yet. */
  private saved: T | null;
  private recordId: string | null;
  private readonly idempotencyKey = newIdempotencyKey();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private retryIndex = 0;
  private blockedUntilChange: string | null = null; // JSON of values that failed validation
  private disposed = false;
  private listeners = new Set<(s: AutosaveSnapshot) => void>();
  private snap: AutosaveSnapshot;

  constructor(opts: AutosaveOptions<T>, initial: { recordId: string | null; values: T }) {
    this.opts = opts;
    this.values = initial.values;
    this.recordId = initial.recordId;
    this.saved = initial.recordId ? this.norm(initial.values) : null;
    this.snap = { state: 'idle', recordId: initial.recordId, error: null, fieldErrors: {}, lastSavedAt: null };
    registry.add(this);
  }

  /** Swap in the latest callbacks (React re-renders create new closures). */
  setOptions(opts: AutosaveOptions<T>) {
    this.opts = opts;
  }

  getSnapshot(): AutosaveSnapshot {
    return this.snap;
  }

  subscribe(fn: (s: AutosaveSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** True while a change has not reached the server yet. */
  hasUnsavedChanges(): boolean {
    return this.dirtyPatch() !== null || this.running !== null;
  }

  change(values: T) {
    if (this.disposed) return;
    this.values = values;
    const patch = this.dirtyPatch();
    if (patch === null) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      if (this.snap.state === 'pending') this.set({ state: this.recordId ? 'saved' : 'idle' });
      return;
    }
    if (this.blockedUntilChange !== null && this.blockedUntilChange !== JSON.stringify(this.norm(values))) {
      this.blockedUntilChange = null;
    }
    this.retryIndex = 0;
    this.schedule(this.opts.debounceMs ?? DEFAULT_DEBOUNCE_MS, 'pending');
  }

  /** Save now. Resolves when everything known at call time has been sent (or has failed). */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.running) await this.running;
    if (this.dirtyPatch() !== null && this.blockedUntilChange === null) {
      await this.run();
    }
  }

  /** Retry after an error, now. */
  retry() {
    this.blockedUntilChange = null;
    this.retryIndex = 0;
    void this.flush();
  }

  /** Stop scheduling. Call flush() first if pending edits must be kept. */
  dispose() {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    registry.delete(this);
    this.listeners.clear();
  }

  // ------------------------------------------------------------------------------------------

  private norm(v: T): T {
    return this.opts.normalise ? this.opts.normalise(v) : v;
  }

  private set(p: Partial<AutosaveSnapshot>) {
    this.snap = { ...this.snap, ...p };
    for (const fn of this.listeners) fn(this.snap);
  }

  /** Fields to send, or null when there is nothing to save (or a new record cannot be created yet). */
  private dirtyPatch(): Partial<T> | null {
    const cur = this.norm(this.values);
    if (!this.recordId) {
      if (!this.opts.create) return null;
      const can = this.opts.canCreate ? this.opts.canCreate(cur) : true;
      return can ? { ...cur } : null;
    }
    const patch: Partial<T> = {};
    let any = false;
    for (const k of Object.keys(cur) as (keyof T)[]) {
      if (!same(cur[k], this.saved?.[k])) {
        patch[k] = cur[k];
        any = true;
      }
    }
    return any ? patch : null;
  }

  private schedule(delay: number, state: AutosaveState) {
    if (this.timer) clearTimeout(this.timer);
    if (this.snap.state !== state) this.set({ state });
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delay);
  }

  private run(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.saveLoop().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async saveLoop(): Promise<void> {
    // Keep going while the form keeps changing during saves.
    for (;;) {
      if (this.blockedUntilChange !== null && this.blockedUntilChange === JSON.stringify(this.norm(this.values))) return;
      const patch = this.dirtyPatch();
      if (patch === null) {
        if (this.recordId && this.snap.state !== 'saved' && this.snap.state !== 'invalid' && this.snap.state !== 'error') {
          this.set({ state: 'saved' });
        }
        return;
      }
      const sending = this.norm(this.values);
      this.set({ state: 'saving' });
      try {
        let kind: 'create' | 'update';
        if (!this.recordId) {
          const created = await this.opts.create!(sending, this.idempotencyKey);
          this.recordId = created.id;
          kind = 'create';
        } else {
          await this.opts.update(this.recordId, patch);
          kind = 'update';
        }
        this.saved = { ...(this.saved || ({} as T)), ...sending };
        this.retryIndex = 0;
        this.blockedUntilChange = null;
        this.set({ state: 'saved', recordId: this.recordId, error: null, fieldErrors: {}, lastSavedAt: Date.now() });
        try {
          this.opts.onSaved?.(this.recordId!, kind);
        } catch (cbErr) {
          console.error('autosave onSaved callback failed:', cbErr);
        }
      } catch (err) {
        const c = classifyError(err);
        if (c.kind === 'retry') {
          const delays = this.opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS;
          if (this.retryIndex < delays.length && !this.disposed) {
            const d = delays[this.retryIndex++];
            this.set({ state: 'retrying', error: `${c.message} Retrying…` });
            this.schedule(d, 'retrying');
          } else {
            this.set({ state: 'error', error: `${c.message} Your changes are kept in the form; they will be sent with your next edit, or press Retry.` });
          }
          return;
        }
        if (c.kind === 'field') {
          this.blockedUntilChange = JSON.stringify(sending);
          this.set({
            state: 'invalid',
            error: c.field ? null : c.message,
            fieldErrors: c.field ? { [c.field]: c.message } : {},
          });
          return;
        }
        this.blockedUntilChange = JSON.stringify(sending);
        this.set({ state: 'error', error: c.message, fieldErrors: c.field ? { [c.field]: c.message } : {} });
        return;
      }
    }
  }
}

/** Save every pending change of every open form now (page hide / close, view switch). */
export async function flushAllAutosaves(): Promise<void> {
  await Promise.all([...registry].map((c) => c.flush().catch(() => undefined)));
}

export function hasPendingAutosaves(): boolean {
  for (const c of registry) if (c.hasUnsavedChanges()) return true;
  return false;
}

let lifecycleInstalled = false;
/** Flush on tab hide / page close and retry when the browser comes back online. */
export function installAutosaveLifecycle() {
  if (lifecycleInstalled || typeof window === 'undefined') return;
  lifecycleInstalled = true;
  const flush = () => void flushAllAutosaves();
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('online', () => {
    for (const c of registry) if (c.getSnapshot().state === 'error') c.retry();
  });
  // The session keeper (sign-in code) fires this when the expiry warning opens and just before the
  // token is dropped, so pending edits are sent while the session is still valid. It is a window
  // event so the two features do not import each other.
  window.addEventListener(FLUSH_EDITS_EVENT, flush);
}

/** Window event that asks every open form to save now (detail.reason: why, for logs only). */
export const FLUSH_EDITS_EVENT = 'ci-compass:flush-edits';

/** Splits a textarea into trimmed non-empty lines. */
export function linesOf(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}
