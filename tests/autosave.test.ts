/** Unit tests for the form autosave engine and the server's PATCH validation. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AutosaveController, classifyError, flushAllAutosaves, linesOf } from '../src/services/autosave.ts';
import { parsePatch, readIdempotencyKey, findIdempotentReplay, scopedIdempotencyKey } from '../src/server/autosaveSupport.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function apiError(message: string, status: number, field: string | null = null) {
  return Object.assign(new Error(message), { status, field });
}

type V = { title: string; note: string };

function fakeServer() {
  const calls: { op: 'create' | 'update'; id?: string; body: any; key?: string }[] = [];
  let nextId = 1;
  const failures: Error[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  return {
    calls,
    failures,
    get maxInFlight() {
      return maxInFlight;
    },
    create: async (v: V, key: string) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await sleep(5);
      inFlight--;
      calls.push({ op: 'create', body: { ...v }, key });
      const f = failures.shift();
      if (f) throw f;
      return { id: `r${nextId++}` };
    },
    update: async (id: string, patch: Partial<V>) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await sleep(5);
      inFlight--;
      calls.push({ op: 'update', id, body: { ...patch } });
      const f = failures.shift();
      if (f) throw f;
      return {};
    },
  };
}

test('autosave: typing is debounced into one request with only the changed field', async () => {
  const srv = fakeServer();
  const c = new AutosaveController<V>(
    { update: srv.update, debounceMs: 20 },
    { recordId: 'a1', values: { title: 'T', note: 'n' } },
  );
  c.change({ title: 'T', note: 'n1' });
  c.change({ title: 'T', note: 'n12' });
  c.change({ title: 'T', note: 'n123' });
  assert.equal(c.getSnapshot().state, 'pending');
  await sleep(60);
  assert.deepEqual(srv.calls, [{ op: 'update', id: 'a1', body: { note: 'n123' } }]);
  assert.equal(c.getSnapshot().state, 'saved');
  c.dispose();
});

test('autosave: a value changed back to what is saved sends nothing', async () => {
  const srv = fakeServer();
  const c = new AutosaveController<V>({ update: srv.update, debounceMs: 20 }, { recordId: 'a1', values: { title: 'T', note: 'n' } });
  c.change({ title: 'T2', note: 'n' });
  c.change({ title: 'T', note: 'n' });
  await sleep(50);
  assert.equal(srv.calls.length, 0);
  c.dispose();
});

test('autosave: new record is created once, with an idempotency key, then updated', async () => {
  const srv = fakeServer();
  const c = new AutosaveController<V>(
    { create: srv.create, update: srv.update, canCreate: (v) => v.title.trim() !== '', debounceMs: 10 },
    { recordId: null, values: { title: '', note: '' } },
  );
  c.change({ title: '', note: 'only a note' });
  await sleep(40);
  assert.equal(srv.calls.length, 0, 'not created until the required field is filled in');
  c.change({ title: 'Risk A', note: 'only a note' });
  await sleep(40);
  c.change({ title: 'Risk AB', note: 'only a note' });
  await sleep(40);
  assert.equal(srv.calls.length, 2);
  assert.equal(srv.calls[0].op, 'create');
  assert.match(srv.calls[0].key!, /^[A-Za-z0-9_-]{8,80}$/);
  assert.deepEqual(srv.calls[1], { op: 'update', id: 'r1', body: { title: 'Risk AB' } });
  assert.equal(c.getSnapshot().recordId, 'r1');
  c.dispose();
});

test('autosave: edits made while a save runs are sent after it, never in parallel', async () => {
  const srv = fakeServer();
  const c = new AutosaveController<V>(
    { create: srv.create, update: srv.update, debounceMs: 1 },
    { recordId: null, values: { title: '', note: '' } },
  );
  c.change({ title: 'a', note: '' });
  await sleep(3); // create is now in flight
  c.change({ title: 'ab', note: '' });
  c.change({ title: 'abc', note: 'x' });
  await c.flush();
  await sleep(20);
  await c.flush();
  assert.equal(srv.maxInFlight, 1);
  assert.equal(srv.calls.filter((x) => x.op === 'create').length, 1, 'exactly one create');
  const last = srv.calls[srv.calls.length - 1];
  assert.deepEqual(last.body, { title: 'abc', note: 'x' });
  c.dispose();
});

test('autosave: a failed create is retried with the same idempotency key (no duplicates)', async () => {
  const srv = fakeServer();
  srv.failures.push(apiError('Network error: reset', 0));
  const c = new AutosaveController<V>(
    { create: srv.create, update: srv.update, debounceMs: 1, retryDelaysMs: [10, 10] },
    { recordId: null, values: { title: '', note: '' } },
  );
  c.change({ title: 'x', note: '' });
  await sleep(15);
  assert.equal(c.getSnapshot().state, 'retrying');
  await sleep(40);
  const creates = srv.calls.filter((x) => x.op === 'create');
  assert.equal(creates.length, 2);
  assert.equal(creates[0].key, creates[1].key);
  assert.equal(c.getSnapshot().state, 'saved');
  c.dispose();
});

test('autosave: 5xx and storage conflicts are retried; gives up with an error and keeps the edit', async () => {
  const srv = fakeServer();
  srv.failures.push(apiError('was changed by another request', 409), apiError('db down', 503), apiError('db down', 503));
  const c = new AutosaveController<V>(
    { update: srv.update, debounceMs: 1, retryDelaysMs: [5, 5] },
    { recordId: 'a1', values: { title: 'T', note: '' } },
  );
  c.change({ title: 'T2', note: '' });
  await sleep(80);
  assert.equal(c.getSnapshot().state, 'error');
  assert.equal(srv.calls.length, 3);
  assert.ok(c.hasUnsavedChanges(), 'edit is kept');
  c.retry();
  await sleep(30);
  assert.equal(c.getSnapshot().state, 'saved');
  assert.equal(srv.calls.length, 4);
  c.dispose();
});

test('autosave: a validation error is shown on the field and not retried until the value changes', async () => {
  const srv = fakeServer();
  srv.failures.push(apiError('Customer code X is already in use.', 409, 'title'));
  const c = new AutosaveController<V>({ update: srv.update, debounceMs: 1, retryDelaysMs: [5] }, { recordId: 'a1', values: { title: 'A', note: '' } });
  c.change({ title: 'X', note: '' });
  await sleep(30);
  const s = c.getSnapshot();
  assert.equal(s.state, 'invalid');
  assert.equal(s.fieldErrors.title, 'Customer code X is already in use.');
  assert.equal(srv.calls.length, 1, 'no retry of a rejected value');
  await c.flush();
  assert.equal(srv.calls.length, 1, 'flush does not resend a rejected value');
  c.change({ title: 'Y', note: '' });
  await sleep(30);
  assert.equal(srv.calls.length, 2);
  assert.equal(c.getSnapshot().state, 'saved');
  assert.deepEqual(c.getSnapshot().fieldErrors, {});
  c.dispose();
});

test('autosave: flushAllAutosaves sends pending edits at once (page hide / sign out)', async () => {
  const srv = fakeServer();
  const c = new AutosaveController<V>({ update: srv.update, debounceMs: 60_000 }, { recordId: 'a1', values: { title: 'A', note: '' } });
  c.change({ title: 'A', note: 'typed just before leaving' });
  assert.equal(srv.calls.length, 0);
  await flushAllAutosaves();
  assert.deepEqual(srv.calls, [{ op: 'update', id: 'a1', body: { note: 'typed just before leaving' } }]);
  c.dispose();
});

test('autosave: error classification', () => {
  assert.equal(classifyError(apiError('x', 0)).kind, 'retry');
  assert.equal(classifyError(apiError('x', 503)).kind, 'retry');
  assert.equal(classifyError(apiError('x', 429)).kind, 'retry');
  assert.equal(classifyError(apiError('changed by another request', 409)).kind, 'retry');
  assert.equal(classifyError(apiError('in use', 409, 'code')).kind, 'field');
  assert.equal(classifyError(apiError('bad', 400, 'dueDate')).kind, 'field');
  assert.equal(classifyError(apiError('no', 403)).kind, 'fatal');
  assert.match(classifyError(apiError('no', 401)).message, /session has ended/);
});

test('linesOf trims and drops empty lines', () => {
  assert.deepEqual(linesOf(' a \n\n b\n'), ['a', 'b']);
});

// ---------------------------------------------------------------------------------------------
// Server-side helpers
// ---------------------------------------------------------------------------------------------

test('parsePatch accepts listed fields, trims text and ignores unknown fields', () => {
  const r = parsePatch(
    { title: '  Hello ', likelihood: 3, junk: 'x', dueDate: '2027-01-31', tags: [' a ', '', 'b'] },
    {
      title: { kind: 'string', label: 'Title', required: true },
      likelihood: { kind: 'int', label: 'L', min: 1, max: 5 },
      dueDate: { kind: 'date', label: 'Due' },
      tags: { kind: 'stringList', label: 'Tags' },
    },
  );
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.deepEqual(r.values, { title: 'Hello', likelihood: 3, dueDate: '2027-01-31', tags: ['a', 'b'] });
    assert.deepEqual(r.fields, ['title', 'likelihood', 'dueDate', 'tags']);
  }
});

test('parsePatch rejects malformed values and names the field', () => {
  const spec = {
    title: { kind: 'string', label: 'Title', required: true, max: 5 },
    likelihood: { kind: 'int', label: 'Likelihood', min: 1, max: 5 },
    status: { kind: 'enum', label: 'Status', values: ['open', 'closed'] },
    dueDate: { kind: 'date', label: 'Due date' },
    email: { kind: 'email', label: 'Email' },
    url: { kind: 'url', label: 'URL' },
    flag: { kind: 'boolean', label: 'Flag' },
    ref: { kind: 'ref', label: 'Ref' },
  } as const;
  const cases: [Record<string, unknown>, string][] = [
    [{ title: '' }, 'title'],
    [{ title: 'toolong' }, 'title'],
    [{ title: { $gt: '' } }, 'title'],
    [{ likelihood: 9 }, 'likelihood'],
    [{ likelihood: '3' }, 'likelihood'],
    [{ status: 'deleted' }, 'status'],
    [{ dueDate: '31/01/2027' }, 'dueDate'],
    [{ email: 'not-an-email' }, 'email'],
    [{ url: 'javascript:alert(1)' }, 'url'],
    [{ url: 'http://plain.example' }, 'url'],
    [{ flag: 'yes' }, 'flag'],
    [{ ref: '../../etc' }, 'ref'],
  ];
  for (const [body, field] of cases) {
    const r = parsePatch(body, spec as any);
    assert.equal(r.ok, false, JSON.stringify(body));
    if (!r.ok) assert.equal(r.field, field);
  }
  assert.equal(parsePatch([1, 2], spec as any).ok, false);
});

test('idempotency keys are validated and scoped to the user', () => {
  assert.deepEqual(readIdempotencyKey({ headers: {} } as any), { ok: true, key: null });
  assert.equal(readIdempotencyKey({ headers: { 'idempotency-key': 'short' } } as any).ok, false);
  assert.equal(readIdempotencyKey({ headers: { 'idempotency-key': 'has spaces in it' } } as any).ok, false);
  const k = '5f0c8a7e-3b1d-4c2a-9e6f-1a2b3c4d5e6f';
  assert.deepEqual(readIdempotencyKey({ headers: { 'idempotency-key': k } } as any), { ok: true, key: k });
  const rows = [{ id: '1', idempotencyKey: scopedIdempotencyKey('u1', k) }];
  assert.equal(findIdempotentReplay(rows, 'u1', k)?.id, '1');
  assert.equal(findIdempotentReplay(rows, 'u2', k), undefined, "another user's key never matches");
  assert.equal(findIdempotentReplay(rows, 'u1', null), undefined);
});

test('autosave: the session keeper event flushes pending edits', async () => {
  const listeners: Record<string, (() => void)[]> = {};
  const fakeWin: any = { addEventListener: (n: string, fn: () => void) => ((listeners[n] ||= []).push(fn)) };
  const g = globalThis as any;
  const hadWin = 'window' in g;
  const hadDoc = 'document' in g;
  g.window = fakeWin;
  g.document = { addEventListener() {}, visibilityState: 'visible' };
  try {
    const { installAutosaveLifecycle, FLUSH_EDITS_EVENT } = await import('../src/services/autosave.ts');
    installAutosaveLifecycle();
    assert.equal(FLUSH_EDITS_EVENT, 'ci-compass:flush-edits');
    const srv = fakeServer();
    const c = new AutosaveController<V>({ update: srv.update, debounceMs: 60_000 }, { recordId: 'a1', values: { title: 'A', note: '' } });
    c.change({ title: 'A', note: 'before expiry' });
    for (const fn of listeners[FLUSH_EDITS_EVENT] || []) fn();
    await sleep(30);
    assert.deepEqual(srv.calls, [{ op: 'update', id: 'a1', body: { note: 'before expiry' } }]);
    c.dispose();
  } finally {
    if (!hadWin) delete g.window;
    if (!hadDoc) delete g.document;
  }
});
