import type {
  DiscoveredSchemaField,
  DiscoveredSchemaRegistryRecord,
  SchemaTelemetryProfileRecord,
} from '../types/platform.ts';
import { classifyTableDefaults, inferModuleForTable } from '../services/pdiMapper.ts';
import { isPiiFieldName } from '../services/piiMasking.ts';
import { enterpriseDb, newUuid } from './database.ts';

export const FOUNDATION_TABLES = new Set<string>([
  'sys_user_group',
  'core_company',
  'cmn_department',
  'cmn_location',
  'cmn_cost_center',
  'cmn_schedule',
  'cmdb_model',
  'service_offering',
  'ast_contract',
]);

function readVal(row: Record<string, any>, field: string): string {
  const val = row?.[field];
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    return String(val.value ?? val.display_value ?? '').trim();
  }
  return String(val).trim();
}

function readDisp(row: Record<string, any>, field: string): string {
  const val = row?.[field];
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    return String(val.display_value ?? val.value ?? '').trim();
  }
  return String(val).trim();
}

export function classifyDiscoveredTable(tableName: string): {
  category: DiscoveredSchemaRegistryRecord['category'];
  csdmLayer: DiscoveredSchemaRegistryRecord['csdmLayer'];
  csdmDomain: string;
  isCustomTable: boolean;
} {
  const normalized = String(tableName || '').trim().toLowerCase();
  const isCustomTable = normalized.startsWith('u_') || normalized.startsWith('u_cmdb');
  const mod = inferModuleForTable(normalized);
  if (isCustomTable) {
    return {
      category: 'custom',
      csdmLayer: 'custom',
      csdmDomain: 'Custom Extension',
      isCustomTable: true,
    };
  }
  if (FOUNDATION_TABLES.has(normalized) || mod === 'csdm_foundation') {
    return {
      category: 'foundation',
      csdmLayer: 'foundation',
      csdmDomain: 'Foundation',
      isCustomTable: false,
    };
  }
  if (mod === 'ire_governance') {
    return {
      category: 'governance',
      csdmLayer: 'operate',
      csdmDomain: 'CMDB Governance',
      isCustomTable: false,
    };
  }
  const defaults = classifyTableDefaults(normalized, normalized);
  const csdmDomain =
    defaults.domain === 'sell_consume'
      ? 'Sell / Consume'
      : defaults.domain === 'design'
        ? 'Design'
        : defaults.domain === 'manage_technical_services'
          ? 'Manage Technical Services'
          : defaults.domain === 'foundation'
            ? 'Foundation'
            : 'Operate';
  return {
    category: 'cmdb',
    csdmLayer: defaults.domain,
    csdmDomain,
    isCustomTable: false,
  };
}

export function computeCompactFieldFillRates(
  rows: Record<string, unknown>[],
  fieldNames: string[],
): { fieldFillRates: Record<string, number>; piiFieldsRedacted: string[] } {
  const piiFieldsRedacted: string[] = [];
  const nonPiiFields: string[] = [];
  for (const fname of fieldNames) {
    if (!fname) continue;
    if (isPiiFieldName(fname)) {
      piiFieldsRedacted.push(fname);
    } else {
      nonPiiFields.push(fname);
    }
  }
  const fieldFillRates: Record<string, number> = {};
  if (rows.length === 0) {
    return { fieldFillRates, piiFieldsRedacted };
  }
  for (const field of nonPiiFields.slice(0, 25)) {
    let populated = 0;
    for (const row of rows) {
      const val = readVal(row as any, field) || readDisp(row as any, field);
      if (val && val !== 'null' && val !== 'undefined') populated += 1;
    }
    fieldFillRates[field] = Math.round((populated / rows.length) * 1000) / 10;
  }
  return { fieldFillRates, piiFieldsRedacted };
}

export async function discoverAndPersistSchemaRegistry(params: {
  customerId: string;
  projectId?: string | null;
  instanceId: string;
  scanRunId?: string;
  baseUrl: string;
  authHeader: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  tables: DiscoveredSchemaRegistryRecord[];
  profiles: SchemaTelemetryProfileRecord[];
}> {
  const fetchImpl = params.fetchImpl || fetch;
  const nowIso = new Date().toISOString();
  const scanRunId = params.scanRunId || `schema-${Date.now()}`;

  const foundationList = Array.from(FOUNDATION_TABLES).join(',');
  const fetchDbObjects = async (query: string, limit: number): Promise<Record<string, any>[]> => {
    try {
      const res = await fetchImpl(
        `${params.baseUrl}/api/now/table/sys_db_object?sysparm_query=${encodeURIComponent(query)}&sysparm_fields=name,label,super_class&sysparm_limit=${limit}&sysparm_display_value=all`,
        {
          method: 'GET',
          headers: { Authorization: params.authHeader, Accept: 'application/json' },
          signal: AbortSignal.timeout(12000),
        },
      );
      if (!res.ok) return [];
      const json = await res.json().catch(() => null);
      return Array.isArray(json?.result) ? json.result : [];
    } catch {
      return [];
    }
  };

  const [customObjs, foundationObjs, cmdbObjs] = await Promise.all([
    fetchDbObjects('nameSTARTSWITHu_', 30),
    fetchDbObjects(`nameIN${foundationList},sys_user`, 25),
    fetchDbObjects('nameSTARTSWITHcmdb_ci', 80),
  ]);

  const seenTables = new Map<string, { label: string; superClass?: string }>();
  const recordDbObj = (obj: Record<string, any>) => {
    const tName = (readVal(obj, 'name') || readDisp(obj, 'name')).toLowerCase();
    if (!tName) return;
    if (tName.includes('_m2m_') || tName.endsWith('_log') || tName.endsWith('_history')) return;
    if (!seenTables.has(tName)) {
      seenTables.set(tName, {
        label: readDisp(obj, 'label') || tName,
        superClass: readDisp(obj, 'super_class') || readVal(obj, 'super_class') || undefined,
      });
    }
  };

  // Reserve priority slots for custom extensions and CSDM foundation tables before cmdb_ci*
  for (const obj of customObjs) recordDbObj(obj);
  for (const obj of foundationObjs) recordDbObj(obj);
  for (const fTable of [
    'cmdb_ci',
    'cmdb_ci_service_business',
    'cmdb_ci_business_app',
    'cmdb_ci_service_discovered',
    'cmdb_ci_service_technical',
    'sys_user',
    'sys_user_group',
    'core_company',
    'cmn_department',
    'cmn_location',
    'cmn_cost_center',
  ]) {
    if (!seenTables.has(fTable)) {
      seenTables.set(fTable, { label: fTable });
    }
  }
  for (const obj of cmdbObjs) recordDbObj(obj);

  const tableNames = Array.from(seenTables.keys()).slice(0, 80);
  const fieldsByTable = new Map<string, DiscoveredSchemaField[]>();

  if (tableNames.length > 0) {
    const chunks: string[][] = [];
    for (let i = 0; i < tableNames.length; i += 16) {
      chunks.push(tableNames.slice(i, i + 16));
    }
    await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const dictQuery = `nameIN${chunk.join(',')}^elementISNOTEMPTY`;
          const res = await fetchImpl(
            `${params.baseUrl}/api/now/table/sys_dictionary?sysparm_query=${encodeURIComponent(dictQuery)}&sysparm_fields=name,element,column_label,internal_type,reference&sysparm_limit=1000&sysparm_display_value=all`,
            {
              method: 'GET',
              headers: { Authorization: params.authHeader, Accept: 'application/json' },
              signal: AbortSignal.timeout(12000),
            },
          );
          if (!res.ok) return;
          const json = await res.json().catch(() => null);
          const rows: Record<string, any>[] = Array.isArray(json?.result) ? json.result : [];
          for (const r of rows) {
            const tName = (readVal(r, 'name') || readDisp(r, 'name')).toLowerCase();
            const element = (readVal(r, 'element') || readDisp(r, 'element')).toLowerCase();
            if (!tName || !element) continue;
            const isPii = isPiiFieldName(element);
            const refTable = readVal(r, 'reference') || readDisp(r, 'reference') || undefined;
            const list = fieldsByTable.get(tName) || [];
            if (!list.some((f) => f.name === element)) {
              list.push({
                name: element,
                label: readDisp(r, 'column_label') || element,
                internalType: readVal(r, 'internal_type') || 'string',
                isCustom: element.startsWith('u_') || tName.startsWith('u_'),
                isReference: Boolean(refTable),
                referenceTable: refTable,
                isPiiCandidate: isPii,
                piiRedacted: isPii,
              });
              fieldsByTable.set(tName, list);
            }
          }
        } catch {
          // Dictionary lookup ACL restricted; keep discovered table records without failing.
        }
      }),
    );
  }

  const state = enterpriseDb.getState();
  const registryStore = (state.discovered_schema_registry ||= []);
  const profileStore = (state.schema_telemetry_profiles ||= []);
  const savedTables: DiscoveredSchemaRegistryRecord[] = [];
  const savedProfiles: SchemaTelemetryProfileRecord[] = [];

  for (const tName of tableNames) {
    const meta = seenTables.get(tName)!;
    const cls = classifyDiscoveredTable(tName);
    const fields = fieldsByTable.get(tName) || [];
    const existingIdx = registryStore.findIndex(
      (r) => r.instanceId === params.instanceId && r.tableName === tName,
    );
    const rec: DiscoveredSchemaRegistryRecord = {
      id: existingIdx >= 0 ? registryStore[existingIdx].id : newUuid(),
      customerId: params.customerId,
      projectId: params.projectId ?? null,
      instanceId: params.instanceId,
      tableName: tName,
      tableLabel: meta.label,
      superClass: meta.superClass,
      category: cls.category,
      csdmLayer: cls.csdmLayer,
      csdmDomain: cls.csdmDomain,
      isCustomTable: cls.isCustomTable,
      discoveredFields: fields,
      piiFieldCount: fields.filter((f) => f.isPiiCandidate).length,
      customFieldCount: fields.filter((f) => f.isCustom).length,
      lastDiscoveredAt: nowIso,
    };
    if (existingIdx >= 0) registryStore[existingIdx] = rec;
    else registryStore.unshift(rec);
    savedTables.push(rec);
  }

  // Compute compact JSONB aggregate telemetry profiles for priority CMDB, Foundation and Custom tables
  const profileTargets = tableNames
    .filter((n) => n.startsWith('u_') || FOUNDATION_TABLES.has(n) || n === 'cmdb_ci' || n.startsWith('cmdb_ci_service') || n === 'cmdb_ci_business_app')
    .slice(0, 12);

  for (const tName of profileTargets) {
    const schemaRec = savedTables.find((t) => t.tableName === tName);
    if (!schemaRec) continue;

    let totalRows = 0;
    try {
      const statsRes = await fetchImpl(
        `${params.baseUrl}/api/now/stats/${encodeURIComponent(tName)}?sysparm_count=true`,
        {
          method: 'GET',
          headers: { Authorization: params.authHeader, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (statsRes.ok) {
        const sJson = await statsRes.json().catch(() => null);
        totalRows = Number(sJson?.result?.stats?.count ?? 0) || 0;
      }
    } catch {
      totalRows = 0;
    }

    const piiFieldsRedacted = schemaRec.discoveredFields
      .filter((f) => f.isPiiCandidate)
      .map((f) => f.name);
    const nonPiiFieldNames = schemaRec.discoveredFields
      .filter((f) => !f.isPiiCandidate)
      .map((f) => f.name)
      .slice(0, 20);

    let sampledRows: Record<string, any>[] = [];
    if (totalRows > 0 && nonPiiFieldNames.length > 0) {
      try {
        const sampleRes = await fetchImpl(
          `${params.baseUrl}/api/now/table/${encodeURIComponent(tName)}?sysparm_fields=${encodeURIComponent(['sys_id', ...nonPiiFieldNames].join(','))}&sysparm_limit=50`,
          {
            method: 'GET',
            headers: { Authorization: params.authHeader, Accept: 'application/json' },
            signal: AbortSignal.timeout(10000),
          },
        );
        if (sampleRes.ok) {
          const sJson = await sampleRes.json().catch(() => null);
          sampledRows = Array.isArray(sJson?.result) ? sJson.result : [];
        }
      } catch {
        sampledRows = [];
      }
    }

    const { fieldFillRates } = computeCompactFieldFillRates(sampledRows, nonPiiFieldNames);
    const fillVals = Object.values(fieldFillRates);
    const completenessPct =
      fillVals.length > 0 ? Math.round((fillVals.reduce((a, b) => a + b, 0) / fillVals.length) * 10) / 10 : 0;
    const ownerCoveragePct = fieldFillRates.owned_by ?? fieldFillRates.manager ?? 0;

    const profileRec: SchemaTelemetryProfileRecord = {
      id: newUuid(),
      customerId: params.customerId,
      projectId: params.projectId ?? null,
      instanceId: params.instanceId,
      scanRunId,
      tableName: tName,
      category: schemaRec.category,
      csdmLayer: schemaRec.csdmLayer,
      totalRowsInInstance: totalRows,
      sampledRows: sampledRows.length,
      completenessPct,
      ownerCoveragePct,
      fieldFillRates,
      metrics: {
        customFields: schemaRec.customFieldCount,
        piiFieldsStripped: schemaRec.piiFieldCount,
      },
      piiFieldsRedacted,
      recordedAt: nowIso,
    };
    profileStore.unshift(profileRec);
    savedProfiles.push(profileRec);
  }

  enterpriseDb.save();
  return { tables: savedTables, profiles: savedProfiles };
}
