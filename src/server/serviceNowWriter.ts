import type { ServiceNowWriteSettings } from './serviceNowWriteSettings.ts';

/**
 * The only module allowed to send create/update/delete requests to ServiceNow.
 * tests/serviceNowWrites.test.ts fails if a POST/PATCH/PUT/DELETE to ServiceNow appears elsewhere.
 *
 * Every call re-reads the admin setting, so switching writes off also stops a run in progress.
 * Dry run sends no write: IRE payloads go to /api/now/identifyreconcile/query (ServiceNow decides
 * insert vs update "without committing the operations in the database") and Table API writes are
 * only recorded.
 */

export interface SnResponse {
  ok: boolean;
  status: number;
  data: any;
  rawText: string;
}

export type SnHttp = (
  url: string,
  authHeader: string,
  method: 'GET' | 'POST' | 'PATCH',
  body?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<SnResponse>;

export const defaultSnHttp: SnHttp = async (url, authHeader, method, body, timeoutMs = 15000) => {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: authHeader,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const rawText = await res.text();
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data, rawText };
};

export class ServiceNowWritesDisabledError extends Error {
  statusCode = 423;
  code = 'SERVICENOW_WRITES_DISABLED';
  constructor(message = 'ServiceNow writes are switched off by an administrator.') {
    super(message);
  }
}

/** Subclass so every existing `instanceof ServiceNowWritesDisabledError` stop-the-run check also catches it. */
export class ServiceNowAssessmentModeError extends ServiceNowWritesDisabledError {
  code = 'ASSESSMENT_MODE';
  constructor(message = 'This workspace is in assessment mode: CI Compass writes nothing to ServiceNow.') {
    super(message);
  }
}

export interface IreItem {
  className: string;
  values: Record<string, unknown>;
}

export interface IreRelation {
  parent: number;
  child: number;
  type: string;
}

export interface IreItemResult {
  className: string;
  operation: string;
  sysId: string;
  errors: Array<{ error: string; message: string }>;
}

export interface IreResult {
  ok: boolean;
  status: number;
  dryRun: boolean;
  items: IreItemResult[];
  relations: IreItemResult[];
  error?: string;
}

export interface TableWriteResult {
  ok: boolean;
  status: number;
  dryRun: boolean;
  sysId: string | null;
  blockedReason?: string;
  error?: string;
}

export interface WriteLogEntry {
  via: 'ire' | 'ire_query' | 'table_api';
  method: 'POST' | 'PATCH';
  target: string;
  sent: boolean;
  /** true when an admin setting stopped it (not a dry run). */
  blocked?: boolean;
  status?: number;
}

export interface ServiceNowWriter {
  readonly dryRun: boolean;
  readonly log: WriteLogEntry[];
  identifyReconcile(items: IreItem[], relations?: IreRelation[]): Promise<IreResult>;
  tableInsert(table: string, payload: Record<string, unknown>): Promise<TableWriteResult>;
  tableUpdate(table: string, sysId: string, payload: Record<string, unknown>): Promise<TableWriteResult>;
}

export const DRY_RUN_ID_PREFIX = 'dryrun:';

export function isPlaceholderId(v: unknown): boolean {
  return typeof v === 'string' && v.startsWith(DRY_RUN_ID_PREFIX);
}

function parseItemResults(list: unknown): IreItemResult[] {
  if (!Array.isArray(list)) return [];
  return list.map((it: any) => ({
    className: String(it?.className ?? ''),
    operation: String(it?.operation ?? ''),
    sysId: String(it?.sysId ?? ''),
    errors: Array.isArray(it?.errors)
      ? it.errors.map((e: any) => ({ error: String(e?.error ?? ''), message: String(e?.message ?? '') }))
      : [],
  }));
}

export function createServiceNowWriter(opts: {
  baseUrl: string;
  authHeader: string;
  dryRun: boolean;
  getSettings: () => Promise<ServiceNowWriteSettings>;
  http?: SnHttp;
}): ServiceNowWriter {
  const http = opts.http || defaultSnHttp;
  const log: WriteLogEntry[] = [];
  let placeholderSeq = 0;

  async function settingsForWrite(): Promise<ServiceNowWriteSettings> {
    const s = await opts.getSettings();
    // Assessment mode refuses dry runs too: an IRE /query call is still the provisioner talking to the instance.
    if (s.assessmentMode) throw new ServiceNowAssessmentModeError();
    if (!opts.dryRun && !s.writesEnabled) throw new ServiceNowWritesDisabledError();
    return s;
  }

  return {
    dryRun: opts.dryRun,
    log,

    async identifyReconcile(items, relations = []) {
      const s = await settingsForWrite();
      const path = opts.dryRun ? '/api/now/identifyreconcile/query' : '/api/now/identifyreconcile';
      const url = `${opts.baseUrl}${path}?sysparm_data_source=${encodeURIComponent(s.ireDataSource)}`;
      const body: Record<string, unknown> = { items };
      if (relations.length > 0) body.relations = relations;
      const resp = await http(url, opts.authHeader, 'POST', body, 20000);
      log.push({ via: opts.dryRun ? 'ire_query' : 'ire', method: 'POST', target: items.map((i) => i.className).join(','), sent: true, status: resp.status });
      const result = resp.data?.result ?? {};
      const out: IreResult = {
        ok: resp.ok,
        status: resp.status,
        dryRun: opts.dryRun,
        items: parseItemResults(result.items),
        relations: parseItemResults(result.relations),
      };
      if (!resp.ok) {
        const msg = resp.data?.error?.message || resp.data?.error?.detail || resp.rawText?.slice(0, 160);
        out.error = `IRE HTTP ${resp.status}${msg ? `: ${String(msg).slice(0, 160)}` : ''}`;
      }
      return out;
    },

    async tableInsert(table, payload) {
      const s = await settingsForWrite();
      if (!s.nonCmdbTableWrites) {
        log.push({ via: 'table_api', method: 'POST', target: table, sent: false, blocked: true });
        return { ok: false, status: 0, dryRun: opts.dryRun, sysId: null, blockedReason: 'Non-CMDB Table API writes are switched off' };
      }
      if (opts.dryRun) {
        log.push({ via: 'table_api', method: 'POST', target: table, sent: false });
        placeholderSeq += 1;
        return { ok: true, status: 0, dryRun: true, sysId: `${DRY_RUN_ID_PREFIX}${table}:${placeholderSeq}` };
      }
      const resp = await http(`${opts.baseUrl}/api/now/table/${encodeURIComponent(table)}`, opts.authHeader, 'POST', payload);
      log.push({ via: 'table_api', method: 'POST', target: table, sent: true, status: resp.status });
      const sysId = resp.data?.result?.sys_id;
      const msg = resp.data?.error?.message || resp.data?.error?.detail;
      return {
        ok: resp.ok,
        status: resp.status,
        dryRun: false,
        sysId: typeof sysId === 'string' ? sysId : typeof sysId?.value === 'string' ? sysId.value : null,
        ...(resp.ok ? {} : { error: `HTTP ${resp.status}${msg ? `: ${String(msg).slice(0, 140)}` : ''}` }),
      };
    },

    async tableUpdate(table, sysId, payload) {
      const s = await settingsForWrite();
      if (!s.nonCmdbTableWrites) {
        log.push({ via: 'table_api', method: 'PATCH', target: table, sent: false, blocked: true });
        return { ok: false, status: 0, dryRun: opts.dryRun, sysId, blockedReason: 'Non-CMDB Table API writes are switched off' };
      }
      if (opts.dryRun) {
        log.push({ via: 'table_api', method: 'PATCH', target: table, sent: false });
        return { ok: true, status: 0, dryRun: true, sysId };
      }
      const resp = await http(
        `${opts.baseUrl}/api/now/table/${encodeURIComponent(table)}/${encodeURIComponent(sysId)}`,
        opts.authHeader,
        'PATCH',
        payload,
      );
      log.push({ via: 'table_api', method: 'PATCH', target: table, sent: true, status: resp.status });
      return { ok: resp.ok, status: resp.status, dryRun: false, sysId, ...(resp.ok ? {} : { error: `HTTP ${resp.status}` }) };
    },
  };
}
