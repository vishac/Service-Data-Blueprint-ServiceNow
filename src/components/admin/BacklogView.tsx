import React, { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, Plus, Search, Trash2, X, ListTodo } from 'lucide-react';
import {
  BACKLOG_PRIORITIES,
  BACKLOG_STATUSES,
  BACKLOG_STATUS_LABELS,
  BACKLOG_TYPES,
  type BacklogItemRecord,
  type BacklogMetaRecord,
  type BacklogPriority,
  type BacklogStatus,
  type BacklogType,
} from '../../types/enterprise';
import {
  createBacklogItem,
  deleteBacklogItem,
  downloadBacklogExport,
  fetchBacklog,
  updateBacklogItem,
} from '../../services/enterpriseApi';
import { backlogToCsv } from '../../services/backlogCsv';
import { AutosaveStatus, FieldError, fieldErrorClass, useAutosave } from '../ui/Autosave';

/**
 * Admin > Product Backlog. Stored in the app database; every change saves on its own (no Save or
 * Discard) and the server checks admin rights and writes an audit entry for each change.
 */

type GroupBy = 'status' | 'theme' | 'none';
type SortBy = 'priority' | 'updated' | 'created' | 'quarter' | 'title';

const PRIORITY_RANK: Record<BacklogPriority, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const TYPE_LABEL: Record<BacklogType, string> = {
  feature: 'Feature',
  bug: 'Bug',
  risk: 'Risk',
  decision: 'Decision',
  research: 'Research',
};
const PRIORITY_CLASS: Record<BacklogPriority, string> = {
  critical: 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]',
  high: 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]',
  medium: 'bg-[var(--color-info-bg)] text-[var(--color-info-text)]',
  low: 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]',
};

const label = 'block text-[11px] font-semibold text-[var(--color-text-primary)] mb-1';
const input = 'ui-input w-full rounded-lg px-3 py-2 text-sm';
const select = 'ui-input rounded-lg px-2.5 py-1.5 text-xs';

function sortItems(list: BacklogItemRecord[], by: SortBy): BacklogItemRecord[] {
  const out = [...list];
  const q = (s: string) => s || '9999-Q9';
  out.sort((a, b) => {
    switch (by) {
      case 'priority':
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || q(a.targetQuarter).localeCompare(q(b.targetQuarter));
      case 'updated':
        return b.updatedAt.localeCompare(a.updatedAt);
      case 'created':
        return b.createdAt.localeCompare(a.createdAt);
      case 'quarter':
        return q(a.targetQuarter).localeCompare(q(b.targetQuarter)) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      case 'title':
        return a.title.localeCompare(b.title);
    }
  });
  return out;
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------------------------
// Editor drawer: autosaves; a new item is created once its title is filled in.
// ---------------------------------------------------------------------------------------------
const BacklogEditor: React.FC<{
  item: BacklogItemRecord | null;
  themes: string[];
  onSaved: (item: BacklogItemRecord) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
}> = ({ item, themes, onSaved, onDeleted, onClose }) => {
  const [title, setTitle] = useState(item?.title || '');
  const [description, setDescription] = useState(item?.description || '');
  const [type, setType] = useState<BacklogType>(item?.type || 'feature');
  const [priority, setPriority] = useState<BacklogPriority>(item?.priority || 'medium');
  const [status, setStatus] = useState<BacklogStatus>(item?.status || 'backlog');
  const [owner, setOwner] = useState(item?.owner || '');
  const [targetQuarter, setTargetQuarter] = useState(item?.targetQuarter || '');
  const [theme, setTheme] = useState(item?.theme || '');
  const [tagsText, setTagsText] = useState((item?.tags || []).join(', '));
  const [sourceLabel, setSourceLabel] = useState(item?.sourceLabel || '');
  const [sourceUrl, setSourceUrl] = useState(item?.sourceUrl || '');
  const [createdId, setCreatedId] = useState<string | null>(item?.id || null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const tags = tagsText
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const values = { title, description, type, priority, status, owner, targetQuarter, theme, tags, sourceLabel, sourceUrl };

  const save = useAutosave(values, {
    recordId: item?.id || null,
    resetKey: item?.id || 'new',
    canCreate: (v) => v.title.trim().length > 0,
    create: async (v, key) => {
      const r = await createBacklogItem(v as Partial<BacklogItemRecord>, { idempotencyKey: key });
      setCreatedId(r.data.id);
      onSaved(r.data);
      return { id: r.data.id };
    },
    update: async (id, patch) => {
      const r = await updateBacklogItem(id, patch as Partial<BacklogItemRecord>);
      onSaved(r.data);
      return r;
    },
  });

  const remove = async () => {
    const id = createdId;
    if (!id) {
      onClose();
      return;
    }
    setDeleteError(null);
    try {
      await deleteBacklogItem(id);
      onDeleted(id);
      onClose();
    } catch (err: any) {
      setDeleteError(err?.message || 'Could not delete the item.');
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" role="dialog" aria-modal="true" aria-label="Backlog item">
      <div className="w-full max-w-xl h-full overflow-y-auto bg-[var(--color-bg-surface)] border-l border-[var(--color-border-default)] p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[var(--color-text-primary)]">{createdId ? 'Backlog item' : 'New backlog item'}</h3>
            <AutosaveStatus status={save} idleHint={createdId ? undefined : 'Enter a title to create the item'} />
          </div>
          <button type="button" onClick={onClose} className="ui-btn-secondary rounded-lg p-1.5" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className={label} htmlFor="bl-title">Title</label>
          <input id="bl-title" className={input + fieldErrorClass(save, 'title')} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} autoFocus />
          <FieldError status={save} field="title" />
        </div>
        <div>
          <label className={label} htmlFor="bl-desc">Description</label>
          <textarea id="bl-desc" rows={5} className={input + fieldErrorClass(save, 'description')} value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} />
          <FieldError status={save} field="description" />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className={label} htmlFor="bl-type">Type</label>
            <select id="bl-type" className={input} value={type} onChange={(e) => setType(e.target.value as BacklogType)}>
              {BACKLOG_TYPES.map((t) => (
                <option key={t} value={t}>{TYPE_LABEL[t]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="bl-priority">Priority</label>
            <select id="bl-priority" className={input} value={priority} onChange={(e) => setPriority(e.target.value as BacklogPriority)}>
              {BACKLOG_PRIORITIES.map((p) => (
                <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="bl-status">Status</label>
            <select id="bl-status" className={input} value={status} onChange={(e) => setStatus(e.target.value as BacklogStatus)}>
              {BACKLOG_STATUSES.map((s) => (
                <option key={s} value={s}>{BACKLOG_STATUS_LABELS[s]}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="bl-owner">Owner</label>
            <input id="bl-owner" className={input + fieldErrorClass(save, 'owner')} value={owner} maxLength={120} onChange={(e) => setOwner(e.target.value)} placeholder="Person or role" />
            <FieldError status={save} field="owner" />
          </div>
          <div>
            <label className={label} htmlFor="bl-quarter">Target quarter</label>
            <input id="bl-quarter" className={input + fieldErrorClass(save, 'targetQuarter')} value={targetQuarter} maxLength={7} onChange={(e) => setTargetQuarter(e.target.value.toUpperCase())} placeholder="2027-Q1" />
            <FieldError status={save} field="targetQuarter" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="bl-theme">Theme</label>
            <input id="bl-theme" list="bl-themes" className={input + fieldErrorClass(save, 'theme')} value={theme} maxLength={80} onChange={(e) => setTheme(e.target.value)} />
            <datalist id="bl-themes">
              {themes.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <FieldError status={save} field="theme" />
          </div>
          <div>
            <label className={label} htmlFor="bl-tags">Tags (comma separated)</label>
            <input id="bl-tags" className={input + fieldErrorClass(save, 'tags')} value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
            <FieldError status={save} field="tags" />
          </div>
        </div>
        <div>
          <label className={label} htmlFor="bl-source">Source</label>
          <input id="bl-source" className={input + fieldErrorClass(save, 'sourceLabel')} value={sourceLabel} maxLength={300} onChange={(e) => setSourceLabel(e.target.value)} placeholder="Where this item comes from" />
          <FieldError status={save} field="sourceLabel" />
        </div>
        <div>
          <label className={label} htmlFor="bl-url">Source link (https)</label>
          <input id="bl-url" className={input + fieldErrorClass(save, 'sourceUrl')} value={sourceUrl} maxLength={500} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://" />
          <FieldError status={save} field="sourceUrl" />
        </div>
        {item && (
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            Created {new Date(item.createdAt).toLocaleString()} · Updated {new Date(item.updatedAt).toLocaleString()}
          </p>
        )}

        <div className="pt-2 border-t border-[var(--color-border-default)] flex items-center gap-2">
          {!confirmDelete ? (
            <button type="button" className="ui-btn-secondary rounded-lg px-3 py-1.5 text-xs inline-flex items-center gap-1.5" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="w-3.5 h-3.5" /> {createdId ? 'Delete item' : 'Discard empty item'}
            </button>
          ) : (
            <>
              <span className="text-xs text-[var(--color-danger-text)]">Delete this item? This cannot be undone.</span>
              <button type="button" className="ui-btn-primary rounded-lg px-3 py-1.5 text-xs" onClick={remove}>Delete</button>
              <button type="button" className="ui-btn-secondary rounded-lg px-3 py-1.5 text-xs" onClick={() => setConfirmDelete(false)}>Keep</button>
            </>
          )}
          {deleteError && <span className="text-xs text-[var(--color-danger-text)]" role="alert">{deleteError}</span>}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------------------------
const BacklogCard: React.FC<{
  item: BacklogItemRecord;
  onOpen: () => void;
  onStatus: (s: BacklogStatus) => void;
  draggable: boolean;
}> = ({ item, onOpen, onStatus, draggable }) => (
  <div
    className="ui-surface rounded-lg p-3 space-y-2 cursor-pointer hover:ring-1 hover:ring-[var(--color-border-strong)]"
    draggable={draggable}
    onDragStart={(e) => {
      e.dataTransfer.setData('text/backlog-id', item.id);
      e.dataTransfer.effectAllowed = 'move';
    }}
    onClick={onOpen}
    onKeyDown={(e) => {
      if (e.key === 'Enter') onOpen();
    }}
    tabIndex={0}
    role="button"
    aria-label={`Open ${item.title}`}
  >
    <div className="flex items-center gap-1.5 flex-wrap">
      <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${PRIORITY_CLASS[item.priority]}`}>{item.priority}</span>
      <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
        {TYPE_LABEL[item.type]}
      </span>
      {item.targetQuarter && <span className="text-[10px] font-mono text-[var(--color-text-secondary)]">{item.targetQuarter}</span>}
    </div>
    <p className="text-sm font-semibold text-[var(--color-text-primary)] leading-snug">{item.title}</p>
    {(item.owner || item.theme) && (
      <p className="text-[11px] text-[var(--color-text-secondary)]">
        {item.owner && <>Owner: {item.owner}</>}
        {item.owner && item.theme && ' · '}
        {item.theme}
      </p>
    )}
    {item.tags.length > 0 && (
      <div className="flex flex-wrap gap-1">
        {item.tags.map((t) => (
          <span key={t} className="text-[10px] px-1.5 py-0.5 rounded-full border border-[var(--color-border-default)] text-[var(--color-text-secondary)]">
            {t}
          </span>
        ))}
      </div>
    )}
    <div className="flex items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
      <select
        aria-label="Status"
        className={select}
        value={item.status}
        onChange={(e) => onStatus(e.target.value as BacklogStatus)}
      >
        {BACKLOG_STATUSES.map((s) => (
          <option key={s} value={s}>{BACKLOG_STATUS_LABELS[s]}</option>
        ))}
      </select>
      {item.sourceUrl && (
        <a
          href={item.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[11px] text-[var(--color-link)] inline-flex items-center gap-1 truncate max-w-[55%]"
          title={item.sourceLabel || item.sourceUrl}
        >
          Source <ExternalLink className="w-3 h-3 shrink-0" />
        </a>
      )}
    </div>
  </div>
);

// ---------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------
export const BacklogView: React.FC = () => {
  const [items, setItems] = useState<BacklogItemRecord[]>([]);
  const [meta, setMeta] = useState<BacklogMetaRecord | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [fType, setFType] = useState<'' | BacklogType>('');
  const [fPriority, setFPriority] = useState<'' | BacklogPriority>('');
  const [fStatus, setFStatus] = useState<'' | BacklogStatus>('');
  const [fTheme, setFTheme] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('priority');
  const [groupBy, setGroupBy] = useState<GroupBy>('status');
  const [editing, setEditing] = useState<{ key: string; item: BacklogItemRecord | null } | null>(null);
  const [dragOver, setDragOver] = useState<BacklogStatus | null>(null);

  const load = async () => {
    setError(null);
    try {
      const res = await fetchBacklog();
      setItems(res.data || []);
      setMeta(res.meta);
      if (res.seededNow > 0) setNotice(`Added ${res.seededNow} items from the project's strategy, research and repository docs. Each links to its source.`);
    } catch (err: any) {
      setError(err?.message || 'Could not load the backlog.');
    } finally {
      setLoaded(true);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const upsert = (it: BacklogItemRecord) =>
    setItems((list) => (list.some((x) => x.id === it.id) ? list.map((x) => (x.id === it.id ? it : x)) : [it, ...list]));

  const changeStatus = async (id: string, status: BacklogStatus) => {
    const prev = items.find((x) => x.id === id);
    if (!prev || prev.status === status) return;
    setItems((list) => list.map((x) => (x.id === id ? { ...x, status } : x)));
    try {
      const r = await updateBacklogItem(id, { status });
      upsert(r.data);
    } catch (err: any) {
      setItems((list) => list.map((x) => (x.id === id ? prev : x)));
      setError(err?.message || 'Could not change the status.');
    }
  };

  const themes = useMemo(() => [...new Set(items.map((i) => i.theme).filter(Boolean))].sort(), [items]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter(
      (i) =>
        (!fType || i.type === fType) &&
        (!fPriority || i.priority === fPriority) &&
        (!fStatus || i.status === fStatus) &&
        (!fTheme || i.theme === fTheme) &&
        (!q ||
          [i.title, i.description, i.owner, i.theme, i.sourceLabel, i.targetQuarter, ...i.tags].some((s) => s.toLowerCase().includes(q))),
    );
    return sortItems(list, sortBy);
  }, [items, query, fType, fPriority, fStatus, fTheme, sortBy]);

  const exportServer = async (format: 'csv' | 'json') => {
    setError(null);
    try {
      const blob = await downloadBacklogExport(format);
      saveBlob(blob, `ci-compass-backlog-${new Date().toISOString().slice(0, 10)}.${format}`);
    } catch (err: any) {
      setError(err?.message || 'Export failed.');
    }
  };
  const exportFiltered = () => {
    saveBlob(new Blob([backlogToCsv(visible)], { type: 'text/csv;charset=utf-8' }), `ci-compass-backlog-filtered-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  const counts = useMemo(() => {
    const c: Record<BacklogStatus, number> = { backlog: 0, next: 0, in_progress: 0, blocked: 0, done: 0 };
    for (const i of items) c[i.status]++;
    return c;
  }, [items]);

  const filtersOn = Boolean(query || fType || fPriority || fStatus || fTheme);

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <ListTodo className="w-5 h-5 text-[var(--color-action-primary)]" /> Product Backlog
          </h2>
          <p className="text-xs text-[var(--color-text-secondary)] mt-1 max-w-3xl">
            Work items for CI Compass itself. Changes save automatically and are audit-logged. Admins only. Nothing here writes to
            ServiceNow.
            {meta && <> Seeded once on {new Date(meta.seededAt).toLocaleDateString()} from the project's sources; deleted items stay deleted.</>}
          </p>
          <p className="text-[11px] text-[var(--color-text-secondary)] mt-1">
            {items.length} items · {BACKLOG_STATUSES.map((s) => `${BACKLOG_STATUS_LABELS[s]} ${counts[s]}`).join(' · ')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="ui-btn-primary rounded-lg px-3 py-2 text-xs inline-flex items-center gap-1.5" onClick={() => setEditing({ key: `new-${Date.now()}`, item: null })}>
            <Plus className="w-3.5 h-3.5" /> New item
          </button>
          <button type="button" className="ui-btn-secondary rounded-lg px-3 py-2 text-xs inline-flex items-center gap-1.5" onClick={() => exportServer('csv')}>
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button type="button" className="ui-btn-secondary rounded-lg px-3 py-2 text-xs inline-flex items-center gap-1.5" onClick={() => exportServer('json')}>
            <Download className="w-3.5 h-3.5" /> JSON
          </button>
          {filtersOn && (
            <button type="button" className="ui-btn-secondary rounded-lg px-3 py-2 text-xs inline-flex items-center gap-1.5" onClick={exportFiltered}>
              <Download className="w-3.5 h-3.5" /> Filtered CSV ({visible.length})
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-lg px-3 py-2 text-xs bg-[var(--color-success-bg)] text-[var(--color-success-text)] flex justify-between gap-2" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {error && (
        <div className="rounded-lg px-3 py-2 text-xs bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] flex justify-between gap-2" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      <div className="ui-surface rounded-xl p-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]" />
          <input aria-label="Search backlog" className="ui-input rounded-lg pl-8 pr-3 py-1.5 text-xs w-56" placeholder="Search title, description, tags…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select aria-label="Filter by type" className={select} value={fType} onChange={(e) => setFType(e.target.value as any)}>
          <option value="">All types</option>
          {BACKLOG_TYPES.map((t) => (
            <option key={t} value={t}>{TYPE_LABEL[t]}</option>
          ))}
        </select>
        <select aria-label="Filter by priority" className={select} value={fPriority} onChange={(e) => setFPriority(e.target.value as any)}>
          <option value="">All priorities</option>
          {BACKLOG_PRIORITIES.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
        <select aria-label="Filter by status" className={select} value={fStatus} onChange={(e) => setFStatus(e.target.value as any)}>
          <option value="">All statuses</option>
          {BACKLOG_STATUSES.map((s) => (
            <option key={s} value={s}>{BACKLOG_STATUS_LABELS[s]}</option>
          ))}
        </select>
        <select aria-label="Filter by theme" className={select} value={fTheme} onChange={(e) => setFTheme(e.target.value)}>
          <option value="">All themes</option>
          {themes.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <span className="mx-1 h-5 w-px bg-[var(--color-border-default)]" />
        <label className="text-[11px] text-[var(--color-text-secondary)] inline-flex items-center gap-1">
          Sort
          <select aria-label="Sort by" className={select} value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)}>
            <option value="priority">Priority</option>
            <option value="quarter">Target quarter</option>
            <option value="updated">Last updated</option>
            <option value="created">Newest</option>
            <option value="title">Title</option>
          </select>
        </label>
        <label className="text-[11px] text-[var(--color-text-secondary)] inline-flex items-center gap-1">
          Group
          <select aria-label="Group by" className={select} value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
            <option value="status">Status board</option>
            <option value="theme">Theme</option>
            <option value="none">None</option>
          </select>
        </label>
        {filtersOn && (
          <button
            type="button"
            className="text-[11px] underline text-[var(--color-text-secondary)]"
            onClick={() => {
              setQuery('');
              setFType('');
              setFPriority('');
              setFStatus('');
              setFTheme('');
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      {!loaded ? (
        <p className="text-xs text-[var(--color-text-secondary)]">Loading backlog…</p>
      ) : groupBy === 'status' ? (
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${BACKLOG_STATUSES.length}, minmax(220px, 1fr))` }}>
          {BACKLOG_STATUSES.map((s) => {
            const col = visible.filter((i) => i.status === s);
            return (
              <div
                key={s}
                className={`rounded-xl p-2 space-y-2 min-h-[160px] border ${
                  dragOver === s ? 'border-[var(--color-action-primary)] bg-[var(--color-bg-hover)]' : 'border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]'
                }`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(s);
                }}
                onDragLeave={() => setDragOver((d) => (d === s ? null : d))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(null);
                  const id = e.dataTransfer.getData('text/backlog-id');
                  if (id) void changeStatus(id, s);
                }}
                aria-label={`${BACKLOG_STATUS_LABELS[s]} column`}
              >
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold uppercase tracking-wide">{BACKLOG_STATUS_LABELS[s]}</span>
                  <span className="text-[11px] font-mono text-[var(--color-text-secondary)]">{col.length}</span>
                </div>
                {col.map((i) => (
                  <BacklogCard key={i.id} item={i} draggable onOpen={() => setEditing({ key: i.id, item: i })} onStatus={(st) => changeStatus(i.id, st)} />
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-5">
          {(groupBy === 'theme' ? [...themes, ''] : ['__all']).map((g) => {
            const list = groupBy === 'theme' ? visible.filter((i) => i.theme === g) : visible;
            if (!list.length) return null;
            return (
              <section key={g || '__none'} className="space-y-2">
                {groupBy === 'theme' && (
                  <h3 className="text-sm font-bold">
                    {g || 'No theme'} <span className="text-[11px] font-mono text-[var(--color-text-secondary)]">{list.length}</span>
                  </h3>
                )}
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {list.map((i) => (
                    <BacklogCard key={i.id} item={i} draggable={false} onOpen={() => setEditing({ key: i.id, item: i })} onStatus={(st) => changeStatus(i.id, st)} />
                  ))}
                </div>
              </section>
            );
          })}
          {visible.length === 0 && <p className="text-xs text-[var(--color-text-secondary)]">No items match.</p>}
        </div>
      )}

      {editing && (
        <BacklogEditor
          key={editing.key}
          item={editing.item}
          themes={themes}
          onSaved={upsert}
          onDeleted={(id) => setItems((list) => list.filter((x) => x.id !== id))}
          onClose={() => setEditing(null)}
        />
      )}
      </div>
    </div>
  );
};
