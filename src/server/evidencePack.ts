/**
 * Regulatory evidence pack, built on the server (schema ci-compass-evidence/2).
 *
 * What makes it evidence rather than a dashboard export:
 * - Provenance per table: the query used, when it was read, rows read against the Aggregate API
 *   count, whether a sampling cap or an error cut it short.
 * - Fail closed: if any in-scope table was not read completely, if the data is not from a client
 *   instance, or if the workspace could still write to ServiceNow, the pack says
 *   "INCOMPLETE - not for submission" and withholds the scores.
 * - Integrity: a SHA-256 over the canonical JSON, recorded in the audit log when issued, so a
 *   pack can be checked later (verifyEvidencePack, scripts/verify-evidence-pack.ts).
 *
 * Data minimisation: functions (critical services/applications) carry their sys_id, results and
 * the names of failing fields. Supporting CIs are counted in the check details, not listed, so the
 * pack is not a copy of the client's inventory.
 */
import { createHash } from 'node:crypto';
import type { PdiConfig, TableCoverage } from '../types/csdm.ts';
import {
  CHECK_LABELS,
  NOT_CHECKABLE_FROM_CMDB,
  REGULATORY_CHECKS,
  SCORE_VERSION,
  type AssuranceResult,
} from '../services/assurance.ts';
import type { AssessmentModeEvent, ServiceNowWriteSettings } from './serviceNowWriteSettings.ts';

export const EVIDENCE_SCHEMA = 'ci-compass-evidence/2';
export const INCOMPLETE_BANNER = 'INCOMPLETE - not for submission';
export const CANONICALIZATION = 'JSON, object keys sorted, no whitespace, "integrity" field removed';

export type Framework = 'DORA' | 'NIS2';

export interface EvidencePack {
  schema: string;
  status: 'complete' | 'incomplete';
  banner: string | null;
  incompleteReasons: string[];
  ruleSet: string;
  framework: Framework | 'all';
  generatedAt: string;
  generatedBy: { email: string; role: string };
  instance: string;
  source: 'client_instance' | 'reference_data';
  writeControl: {
    assessmentMode: boolean;
    assessmentModeSince: string | null;
    assessmentModeSource: 'env' | 'setting' | null;
    writesEnabled: boolean;
    /** Earliest read time of an in-scope table: the start of the scan this pack is built from. */
    scanStartedAt: string | null;
    /** True only when assessment mode was on, without a break, from scanStartedAt to generatedAt. */
    onForWholeScan: boolean;
    /** Every switch of the mode from scanStartedAt onward (an admin or operator turning it on or off). */
    changesDuringScan: AssessmentModeEvent[];
  };
  scope: { rule: string; functions: number; status: 'criticality' | 'none' };
  population: AssuranceResult['population'];
  tables: TableCoverage[];
  checks: Array<{ id: string; framework: string; reference: string; label: string; field: string; passing: number; failing: number; notCheckable: number }>;
  scores: { dora: number | null; nis2: number | null } | null;
  scoresWithheldReason: string | null;
  functions: Array<{
    sysId: string;
    name: string;
    class: string;
    owner: string;
    supportGroup: string;
    results: Record<string, { status: string; detail: string }>;
    failingFields: string[];
  }>;
  notCheckableFromCmdb: string[];
  integrity?: { algorithm: 'sha256'; canonicalization: string; sha256: string };
}

/** Tables whose completeness decides whether the pack is evidence: CI classes and relationships. */
export function isInScopeTable(name: string): boolean {
  return name === 'cmdb_rel_ci' || name.startsWith('cmdb_ci');
}

export function instanceHost(pdi?: PdiConfig): string | null {
  const url = String(pdi?.instanceUrl || '').trim();
  if (!pdi?.connected || pdi.mode !== 'live_pdi' || !url) return null;
  try {
    return new URL(url.startsWith('http') ? url : `https://${url}`).host.toLowerCase();
  } catch {
    return null;
  }
}

/** Earliest read time among in-scope tables, or null when nothing was read with a coverage record. */
export function scanStartedAt(pdi: PdiConfig | undefined): string | null {
  const times = (pdi?.ingestedTables || [])
    .filter((t) => isInScopeTable(t.name) && t.coverage?.readAt)
    .map((t) => Date.parse(t.coverage!.readAt))
    .filter((n) => Number.isFinite(n));
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}

/**
 * Whether assessment mode covered the whole scan. An admin can switch it off and on again in the
 * app, so "on now" is not enough: the current on-period must have started before the first read.
 * A deployment lock (env) cannot be switched in the app, so it counts as on throughout.
 */
export function assessmentCoverage(pdi: PdiConfig | undefined, write: ServiceNowWriteSettings) {
  const start = scanStartedAt(pdi);
  const startMs = start ? Date.parse(start) : NaN;
  const changesDuringScan = (write.assessmentModeHistory || []).filter((e) => Number.isFinite(startMs) && Date.parse(e.at) >= startMs);
  let onForWholeScan = false;
  if (write.assessmentMode && start) {
    if (write.assessmentModeSource === 'env') onForWholeScan = true;
    else if (write.assessmentModeSince) onForWholeScan = Date.parse(write.assessmentModeSince) <= startMs && !changesDuringScan.length;
  }
  return { start, onForWholeScan, changesDuringScan };
}

/** Why the pack cannot be submitted. Empty = complete. */
export function completenessReasons(pdi: PdiConfig | undefined, write: ServiceNowWriteSettings): { reasons: string[]; tables: TableCoverage[] } {
  const reasons: string[] = [];
  const host = instanceHost(pdi);
  if (!host) reasons.push('The data is not from a connected client instance (reference or offline data).');
  if (!write.assessmentMode) {
    reasons.push('The workspace is not in assessment mode, so CI Compass could write to this instance while it was assessed.');
  } else {
    const cov = assessmentCoverage(pdi, write);
    if (cov.start && !cov.onForWholeScan) {
      const offs = cov.changesDuringScan.filter((e) => !e.on).length;
      reasons.push(
        offs
          ? `Assessment mode was switched off ${offs} time(s) after the scan started (${cov.start}), so CI Compass could have written to this instance during the assessment. Rescan with the mode on.`
          : `Assessment mode was turned on (${write.assessmentModeSince || 'time unknown'}) after the scan started (${cov.start}). Rescan with the mode on.`,
      );
    }
  }
  const ingested = (pdi?.ingestedTables || []).filter((t) => isInScopeTable(t.name) && (t.recordCount > 0 || t.status === 'error'));
  const tables: TableCoverage[] = [];
  for (const t of ingested) {
    if (t.status === 'error') {
      reasons.push(`${t.name}: could not be read (${t.missingReason || t.errorMessage || 'error'}).`);
      continue;
    }
    if (!t.coverage) {
      reasons.push(`${t.name}: no read record (loaded before coverage was tracked). Rescan.`);
      continue;
    }
    tables.push(t.coverage);
    const c = t.coverage;
    if (c.complete) continue;
    if (c.partialError) reasons.push(`${c.table}: read stopped by an error after ${c.rowsRead} row(s).`);
    else if (c.countSource !== 'stats') reasons.push(`${c.table}: no exact row count (Aggregate API unavailable), so completeness cannot be shown.`);
    else if (c.capped) reasons.push(`${c.table}: ${c.rowsRead} of ${c.totalCount} row(s) read (cap ${c.rowCap}). Use assessment mode for a full read.`);
    else reasons.push(`${c.table}: ${c.rowsRead} of ${c.totalCount} row(s) read.`);
  }
  if (host && !ingested.length) reasons.push('No CMDB table was read.');
  tables.sort((a, b) => a.table.localeCompare(b.table));
  return { reasons, tables };
}

/** Deterministic JSON: sorted keys, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

export function packDigest(pack: EvidencePack): string {
  const { integrity: _i, ...body } = pack;
  return createHash('sha256').update(canonicalJson(body), 'utf8').digest('hex');
}

export function buildEvidencePack(input: {
  result: AssuranceResult;
  pdiConfig?: PdiConfig;
  writeSettings: ServiceNowWriteSettings;
  generatedBy: { email: string; role: string };
  framework?: Framework;
  now?: Date;
}): EvidencePack {
  const { result, pdiConfig, writeSettings } = input;
  const { reasons, tables } = completenessReasons(pdiConfig, writeSettings);
  if (result.regulatoryScope === 'none') {
    reasons.push('No service or application has business criticality set, so the critical functions in scope are unknown.');
  }
  const complete = reasons.length === 0;
  const checks = REGULATORY_CHECKS.filter((r) => !input.framework || r.framework === input.framework);
  const summaries = new Map(result.regulatory.map((r) => [r.id, r]));
  const scope = result.services.filter((s) => s.critical);

  const pack: EvidencePack = {
    schema: EVIDENCE_SCHEMA,
    status: complete ? 'complete' : 'incomplete',
    banner: complete ? null : INCOMPLETE_BANNER,
    incompleteReasons: reasons,
    ruleSet: SCORE_VERSION,
    framework: input.framework || 'all',
    generatedAt: (input.now || new Date()).toISOString(),
    generatedBy: input.generatedBy,
    instance: instanceHost(pdiConfig) || 'reference-data',
    source: instanceHost(pdiConfig) ? 'client_instance' : 'reference_data',
    writeControl: (() => {
      const cov = assessmentCoverage(pdiConfig, writeSettings);
      return {
        assessmentMode: writeSettings.assessmentMode,
        assessmentModeSince: writeSettings.assessmentModeSince,
        assessmentModeSource: writeSettings.assessmentModeSource,
        writesEnabled: writeSettings.writesEnabled,
        scanStartedAt: cov.start,
        onForWholeScan: cov.onForWholeScan,
        changesDuringScan: cov.changesDuringScan,
      };
    })(),
    scope: {
      rule: 'Services and applications with business criticality mission critical or business critical. The client must confirm this matches its critical or important functions.',
      functions: scope.length,
      status: result.regulatoryScope,
    },
    population: result.population,
    tables,
    checks: checks.map((r) => {
      const sm = summaries.get(r.id);
      return {
        id: r.id,
        framework: r.framework,
        reference: r.reference,
        label: r.label,
        field: CHECK_LABELS[r.check].field,
        passing: sm?.passing ?? 0,
        failing: sm?.failing ?? 0,
        notCheckable: sm?.notCheckable ?? 0,
      };
    }),
    scores: complete ? { dora: result.scores.dora, nis2: result.scores.nis2 } : null,
    scoresWithheldReason: complete ? null : 'Scores are withheld because the evidence is incomplete. A score from a sample could read as a pass.',
    functions: scope.map((s) => {
      const failing = checks.filter((r) => s.regulatory[r.id] === 'fail');
      return {
        // Live CIs are keyed "sn-<sys_id>" (pdiMapper); anything else has no ServiceNow sys_id.
        sysId: s.ciId.startsWith('sn-') && /^[0-9a-f]{32}$/i.test(s.ciId.slice(3)) ? s.ciId.slice(3) : '',
        name: s.name,
        class: s.ciClass,
        owner: s.owner,
        supportGroup: s.supportGroup,
        results: Object.fromEntries(checks.map((r) => [r.id, { status: s.regulatory[r.id], detail: s.checks[r.check].detail }])),
        failingFields: [...new Set(failing.map((r) => CHECK_LABELS[r.check].field))],
      };
    }),
    notCheckableFromCmdb: NOT_CHECKABLE_FROM_CMDB,
  };
  pack.integrity = { algorithm: 'sha256', canonicalization: CANONICALIZATION, sha256: packDigest(pack) };
  return pack;
}

/** Recomputes the digest. `matches` false = the file was changed after it was issued. */
export function verifyEvidencePack(pack: unknown): { ok: boolean; matches: boolean; claimed: string | null; computed: string | null; error?: string } {
  if (!pack || typeof pack !== 'object') return { ok: false, matches: false, claimed: null, computed: null, error: 'Not a JSON object.' };
  const p = pack as EvidencePack;
  if (p.schema !== EVIDENCE_SCHEMA) return { ok: false, matches: false, claimed: null, computed: null, error: `Unknown schema: ${String(p.schema)}` };
  const claimed = typeof p.integrity?.sha256 === 'string' ? p.integrity.sha256 : null;
  const computed = packDigest(p);
  return { ok: true, matches: claimed === computed, claimed, computed };
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Human-readable CSV of the same pack. The JSON form, with its digest, is the record of evidence. */
export function evidencePackCsv(pack: EvidencePack): string {
  const lines: string[] = [];
  const row = (...cells: unknown[]) => lines.push(cells.map(csvCell).join(','));
  row(pack.status === 'complete' ? 'COMPLETE' : INCOMPLETE_BANNER);
  for (const r of pack.incompleteReasons) row('Reason', r);
  row('Instance', pack.instance, 'Rule set', pack.ruleSet, 'Generated', pack.generatedAt, 'By', pack.generatedBy.email);
  row('Assessment mode', pack.writeControl.assessmentMode ? 'on' : 'off', 'ServiceNow writes', pack.writeControl.writesEnabled ? 'on' : 'off');
  row('Scan started', pack.writeControl.scanStartedAt || '', 'Assessment mode on for the whole scan', pack.writeControl.onForWholeScan ? 'yes' : 'no');
  for (const e of pack.writeControl.changesDuringScan) row('Assessment mode change during scan', e.on ? 'on' : 'off', e.at, e.by, e.reason || '');
  row('SHA-256 of the JSON pack', pack.integrity?.sha256 || '');
  lines.push('');
  const checks = pack.checks;
  row('Function (service/app)', 'sys_id', 'Class', 'Owner', 'Support group', ...checks.map((c) => `${c.framework}: ${c.label}`), 'Failing fields');
  for (const f of pack.functions) {
    row(f.name, f.sysId, f.class, f.owner, f.supportGroup, ...checks.map((c) => f.results[c.id]?.status ?? ''), f.failingFields.join('; '));
  }
  lines.push('');
  row('Table', 'Rows read', 'Exact count', 'Count source', 'Cap', 'Complete', 'Read at', 'Query', 'Error');
  for (const t of pack.tables) row(t.table, t.rowsRead, t.totalCount ?? '', t.countSource, t.rowCap ?? '', t.complete ? 'yes' : 'no', t.readAt, t.query, t.partialError || '');
  lines.push('');
  row('Not checkable from a CMDB');
  for (const n of pack.notCheckableFromCmdb) row(n);
  return lines.join('\n');
}
