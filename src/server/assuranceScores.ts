/**
 * Score records saved after every ServiceNow scan, sync or offline import (and on request).
 *
 * A record holds counts and percentages only (see AssuranceScoreRecord): no CI names, ids,
 * owners or any other row from the client's CMDB. That is what makes it safe to keep for trend
 * and to compare across instances and what would be allowed to leave a client's environment
 * in the in-instance architecture.
 *
 * Storage: the app's own store (JSON file, or PostgreSQL table assurance_scores from migration
 * 004). Nothing here talks to ServiceNow.
 */
import { randomUUID } from 'node:crypto';
import { enterpriseDb } from './database.ts';
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiOperationalData } from '../types/csdm.ts';
import {
  AssuranceScoreRecord,
  ScoreSource,
  buildBenchmark,
  computeAssurance,
  toScoreRecord,
  type Benchmark,
} from '../services/assurance.ts';

/** Keep at most this many records per instance (oldest dropped first). */
export const MAX_RECORDS_PER_INSTANCE = 400;

export interface ScoreInputs {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  pdiConfig?: PdiConfig;
}

export function instanceKey(pdiConfig?: PdiConfig): string {
  const url = String(pdiConfig?.instanceUrl || '').trim();
  if (pdiConfig?.connected && url) {
    try {
      return new URL(url.startsWith('http') ? url : `https://${url}`).host.toLowerCase();
    } catch {
      return url.toLowerCase();
    }
  }
  return 'reference-data';
}

export function listScoreRecords(): AssuranceScoreRecord[] {
  return [...(enterpriseDb.getState().assurance_scores || [])].sort((a, b) => (a.takenAt < b.takenAt ? -1 : 1));
}

/** Computes the score from the data now loaded and saves a record. Returns it, or null when nothing is loaded. */
export function recordScore(source: ScoreSource, data: ScoreInputs, takenBy?: string): AssuranceScoreRecord | null {
  if (!data.cis.length) return null;
  const result = computeAssurance({
    cis: data.cis,
    relationships: data.relationships,
    operationalData: data.operationalData,
    pdiConfig: data.pdiConfig,
  });
  const record = toScoreRecord(result, { id: randomUUID(), source, instance: instanceKey(data.pdiConfig), takenBy });
  const state = enterpriseDb.getState();
  const rows = (state.assurance_scores ||= []);
  rows.unshift(record); // newest first, like audit_logs, so a load limit keeps the latest
  const mine = rows.filter((r) => r.instance === record.instance);
  if (mine.length > MAX_RECORDS_PER_INSTANCE) {
    const drop = new Set(
      mine
        .sort((a, b) => (a.takenAt < b.takenAt ? -1 : 1))
        .slice(0, mine.length - MAX_RECORDS_PER_INSTANCE)
        .map((r) => r.id),
    );
    state.assurance_scores = rows.filter((r) => !drop.has(r.id));
  }
  enterpriseDb.save();
  return record;
}

/** Saves a record, logging instead of failing the caller (a scan must not fail because scoring did). */
export function recordScoreSafely(source: ScoreSource, data: ScoreInputs, takenBy?: string): AssuranceScoreRecord | null {
  try {
    return recordScore(source, data, takenBy);
  } catch (err) {
    console.error('[assurance] could not save score record:', (err as Error).message);
    return null;
  }
}

// ---------- Pooling consent ----------

/**
 * Whether a client's contract allows its anonymised scores to be pooled into the benchmark.
 * Opt-in: no record, or pooling false, means the instance is never pooled. Withdrawing consent
 * takes the instance out of every benchmark at once (its own trend is kept for the client).
 */
export interface BenchmarkConsent {
  instance: string;
  pooling: boolean;
  /** Where the permission is written down, e.g. "MSA 2027-014 clause 12.3". Required to switch pooling on. */
  contractReference: string;
  recordedAt: string;
  recordedBy: string;
}

const CONTRACT_REF_PATTERN = /^[\p{L}\p{N} .,:;()\/#_\-]{3,120}$/u;

export function validateConsentPatch(body: unknown): { patch?: { pooling: boolean; contractReference: string }; error?: string } {
  if (!body || typeof body !== 'object') return { error: 'Body must be a JSON object.' };
  const b = body as Record<string, unknown>;
  for (const k of Object.keys(b)) if (k !== 'pooling' && k !== 'contractReference') return { error: `Unknown field: ${k}` };
  if (typeof b.pooling !== 'boolean') return { error: 'pooling must be true or false.' };
  const ref = typeof b.contractReference === 'string' ? b.contractReference.trim() : '';
  if (b.pooling && !CONTRACT_REF_PATTERN.test(ref)) {
    return { error: 'To allow pooling, give the contract reference that permits it (3-120 characters).' };
  }
  if (ref && !CONTRACT_REF_PATTERN.test(ref)) return { error: 'contractReference must be 3-120 letters, digits or simple punctuation.' };
  return { patch: { pooling: b.pooling, contractReference: ref } };
}

export function consentFor(instance: string): BenchmarkConsent | null {
  return (enterpriseDb.getState().benchmark_consent || []).find((c) => c.instance === instance) || null;
}

/** Instances whose client has consented to pooling. Reference data can never be pooled. */
export function consentedInstances(): Set<string> {
  return new Set(
    (enterpriseDb.getState().benchmark_consent || []).filter((c) => c.pooling && c.instance !== 'reference-data').map((c) => c.instance),
  );
}

export function setConsent(instance: string, patch: { pooling: boolean; contractReference: string }, actorId: string): BenchmarkConsent {
  const state = enterpriseDb.getState();
  const rows = (state.benchmark_consent ||= []);
  const next: BenchmarkConsent = { instance, ...patch, recordedAt: new Date().toISOString(), recordedBy: actorId };
  const idx = rows.findIndex((r) => r.instance === instance);
  if (idx >= 0) rows[idx] = next;
  else rows.push(next);
  enterpriseDb.save();
  return next;
}

export interface ScoreHistoryResponse {
  instance: string;
  history: AssuranceScoreRecord[];
  benchmark: Benchmark;
  consent: BenchmarkConsent | null;
}

/**
 * History for the instance now loaded, plus an anonymised benchmark built only from instances with
 * recorded consent. Other instances' host names never leave the server: peers are "Peer 1", "Peer 2", ...
 */
export function scoreHistoryFor(pdiConfig?: PdiConfig): ScoreHistoryResponse {
  const instance = instanceKey(pdiConfig);
  const all = listScoreRecords();
  return {
    instance,
    history: all.filter((r) => r.instance === instance),
    benchmark: buildBenchmark(all, instance, consentedInstances()),
    consent: consentFor(instance),
  };
}
