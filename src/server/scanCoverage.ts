/**
 * How much of each ServiceNow table a scan actually read, so evidence can say whether it covers
 * the whole population or a sample. Also the paging helper used for table discovery.
 *
 * Nothing here sends a write: only GET URLs are built.
 */
import type { TableCoverage } from '../types/csdm.ts';
import { DEFAULT_TENANT_ID, getWriteSettingsStore } from './serviceNowWriteSettings.ts';

/** sys_db_object filter for CMDB, CSDM, ITOM, HAM/SAM, SBOM, AI-asset and custom u_cmdb tables. */
export const TABLE_DISCOVERY_QUERY =
  'nameSTARTSWITHcmdb_ci^ORnameSTARTSWITHu_cmdb^ORnameSTARTSWITHsn_cmdb^ORnameSTARTSWITHcmdb_sam^ORnameSTARTSWITHalm_' +
  '^ORnameSTARTSWITHem_^ORnameSTARTSWITHdiscovery_^ORnameSTARTSWITHsamp_^ORnameSTARTSWITHsn_sbom^ORnameSTARTSWITHsn_gf_' +
  '^ORnameSTARTSWITHsn_align_^ORnameSTARTSWITHcmdb_model^ORDERBYname';

/** Safety ceiling for discovery; hitting it is reported, never silent. */
export const TABLE_DISCOVERY_MAX = 5000;

/** Query string used for every table row read (recorded in the evidence pack as provenance). */
export const TABLE_READ_PARAMS = 'sysparm_display_value=all&sysparm_exclude_reference_link=true';

/** Default memory ceiling per table for a full read. */
export const DEFAULT_SCAN_MAX_ROWS = 100_000;

export function scanMaxRows(): number {
  const n = Number(String(process.env.SCAN_MAX_ROWS || '').trim());
  return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : DEFAULT_SCAN_MAX_ROWS;
}

/**
 * Full read (no sampling caps) when the workspace is in assessment mode or the operator set
 * SCAN_FULL_READ=true. Otherwise the scan keeps its fast sampling caps and says so per table.
 */
export async function scanFullReadEnabled(): Promise<boolean> {
  if (/^(1|true|yes|on)$/i.test(String(process.env.SCAN_FULL_READ || '').trim())) return true;
  try {
    return (await getWriteSettingsStore().get(DEFAULT_TENANT_ID)).assessmentMode;
  } catch {
    return false;
  }
}

/**
 * Coverage of one table. Complete only when an exact count came from the Aggregate API and every
 * counted row was read with no error. A 1-row probe is not a count, so it can never be complete
 * unless the table is empty.
 */
export function tableCoverage(input: {
  table: string;
  rowsRead: number;
  totalCount: number | null;
  countSource: TableCoverage['countSource'];
  rowCap: number | null;
  fullRead: boolean;
  partialError?: string;
  readAt?: string;
}): TableCoverage {
  const exact = input.countSource === 'stats' && input.totalCount !== null;
  const capped = input.rowCap !== null && input.rowsRead >= input.rowCap && (!exact || input.totalCount! > input.rowsRead);
  const complete = exact && !input.partialError && input.rowsRead >= input.totalCount!;
  return {
    table: input.table,
    query: `/api/now/table/${input.table}?${TABLE_READ_PARAMS}`,
    readAt: input.readAt || new Date().toISOString(),
    rowsRead: input.rowsRead,
    totalCount: input.totalCount,
    countSource: input.countSource,
    rowCap: input.rowCap,
    capped,
    fullRead: input.fullRead,
    complete,
    ...(input.partialError ? { partialError: input.partialError } : {}),
  };
}

/** Reads every page of a Table API list. `complete` is false when maxRows stopped it. */
export async function fetchAllPages<T = any>(
  urlFor: (limit: number, offset: number) => string,
  fetchJson: (url: string) => Promise<any>,
  opts: { pageSize: number; maxRows: number },
): Promise<{ rows: T[]; complete: boolean }> {
  const rows: T[] = [];
  let offset = 0;
  while (rows.length < opts.maxRows) {
    const limit = Math.min(opts.pageSize, opts.maxRows - rows.length);
    const json = await fetchJson(urlFor(limit, offset));
    const batch: T[] = Array.isArray(json?.result) ? json.result : [];
    rows.push(...batch);
    if (batch.length < limit) return { rows, complete: true };
    offset += batch.length;
  }
  return { rows, complete: false };
}
