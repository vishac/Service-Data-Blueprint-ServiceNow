import type {
  CiRelationship,
  ConfigurationItem,
  PdiIngestedTable,
} from '../types/csdm';
import type { BundleTableDef, CmdbCsdmBundle } from '../data/cmdbCsdmBundles';

export type WaffleCellType = 'verified' | 'partial' | 'incomplete' | 'empty';

export interface WaffleCell {
  id: number;
  type: WaffleCellType;
}

export interface BundleStrengthItem {
  title: string;
  metric: string;
  detail: string;
}

export interface BundleWeaknessItem {
  title: string;
  metric: string;
  severity: 'critical' | 'warning';
  remediation: string;
}

export interface BundleWaffleAnalysisResult {
  total: number;
  verifiedRaw: number;
  partialRaw: number;
  incompleteRaw: number;
  verifiedPct: number;
  partialPct: number;
  incompletePct: number;
  cells: WaffleCell[];
  grade: 'A' | 'B' | 'C' | 'D' | 'N/A';
  summary: string;
  ownerCoveragePct: number;
  linkedCoveragePct: number;
  operationalCoveragePct: number;
  discoveredCustomTables: PdiIngestedTable[];
  discoveredFoundationTables: PdiIngestedTable[];
  populatedBundleTablesCount: number;
  scannedBundleTablesCount: number;
  totalLiveTableRows: number;
  strengths: BundleStrengthItem[];
  weaknesses: BundleWeaknessItem[];
}

const FOUNDATION_TABLE_SET = new Set([
  'core_company',
  'cmn_location',
  'cmn_department',
  'cmn_cost_center',
  'cmn_schedule',
  'sys_user_group',
  'cmdb_model',
  'service_offering',
  'ast_contract',
]);

export function filterCisForBundle(
  cis: ConfigurationItem[],
  bundleKey: CmdbCsdmBundle['key'],
): ConfigurationItem[] {
  if (bundleKey === 'all') return cis;
  if (bundleKey === 'cmdb_infra') {
    return cis.filter(
      (c) =>
        [
          'virtual_machine',
          'virtual_host',
          'kubernetes_cluster',
          'k8s_pod',
          'cloud_storage',
          'pdu',
          'database',
          'database_cluster',
        ].includes(c.category) || /server|vm|storage|linux|win/i.test(c.ciClass || ''),
    );
  }
  if (bundleKey === 'cmdb_apps') {
    return cis.filter(
      (c) =>
        [
          'web_server',
          'app_component',
          'app_layer',
          'microservice',
          'api_gateway',
          'database',
          'database_cluster',
        ].includes(c.category) || /appl|db|web|tomcat|docker|kubernetes/i.test(c.ciClass || ''),
    );
  }
  if (bundleKey === 'cmdb_network') {
    return cis.filter(
      (c) =>
        ['load_balancer', 'vpc_network', 'api_gateway'].includes(c.category) ||
        /netgear|ip_|lb|switch|router|firewall/i.test(c.ciClass || ''),
    );
  }
  if (bundleKey === 'csdm_business_apps') {
    return cis.filter(
      (c) =>
        c.domain === 'design' ||
        ['business_application', 'information_object', 'application_model'].includes(c.category),
    );
  }
  if (bundleKey === 'csdm_services') {
    return cis.filter(
      (c) => c.domain === 'sell_consume' || c.domain === 'manage_technical_services',
    );
  }
  if (bundleKey === 'csdm_ai_assets') {
    return cis.filter((c) => /ai|sbom/i.test(c.ciClass || ''));
  }
  if (bundleKey === 'csdm_foundation') {
    return cis.filter((c) => c.domain === 'foundation');
  }
  return cis;
}

function largestRemainderPercentages(counts: [number, number, number]): [number, number, number] {
  const total = counts[0] + counts[1] + counts[2];
  if (total <= 0) return [0, 0, 0];
  const exact = counts.map((c) => (c / total) * 100);
  const floored = exact.map((v) => Math.floor(v)) as [number, number, number];
  let remainder = 100 - (floored[0] + floored[1] + floored[2]);
  const order = exact
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);
  let ptr = 0;
  while (remainder > 0 && ptr < order.length) {
    floored[order[ptr].idx] += 1;
    remainder -= 1;
    ptr += 1;
  }
  return floored;
}

export function computeBundleWaffleAndAnalysis(params: {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  bundleKey: CmdbCsdmBundle['key'];
  bundleTables: BundleTableDef[];
  ingestedTables?: PdiIngestedTable[];
}): BundleWaffleAnalysisResult {
  const { cis, relationships, bundleKey, bundleTables, ingestedTables = [] } = params;
  const tableMap = new Map<string, PdiIngestedTable>();
  for (const t of ingestedTables) {
    tableMap.set(t.name.toLowerCase(), t);
  }

  let totalLiveTableRows = 0;
  let populatedBundleTablesCount = 0;
  let scannedBundleTablesCount = 0;

  for (const bt of bundleTables) {
    const found = tableMap.get(bt.name.toLowerCase());
    if (found && found.status !== 'pending') {
      scannedBundleTablesCount += 1;
      if (found.status === 'synced') {
        totalLiveTableRows += found.recordCount;
        if (found.recordCount > 0) populatedBundleTablesCount += 1;
      }
    }
  }

  const discoveredCustomTables = ingestedTables.filter(
    (t) => t.name.toLowerCase().startsWith('u_') || t.module === 'custom',
  );
  const discoveredFoundationTables = ingestedTables.filter(
    (t) => FOUNDATION_TABLE_SET.has(t.name.toLowerCase()) || t.module === 'csdm_foundation',
  );

  // Also credit custom and foundation table rows when viewing "all" or "csdm_foundation"
  if (bundleKey === 'all') {
    const staticNames = new Set(bundleTables.map((t) => t.name.toLowerCase()));
    for (const extra of ingestedTables) {
      if (!staticNames.has(extra.name.toLowerCase()) && extra.status === 'synced') {
        totalLiveTableRows += extra.recordCount;
      }
    }
  }

  const relevantCis = filterCisForBundle(cis, bundleKey);
  const total = relevantCis.length;

  const linkedCiIds = new Set<string>();
  for (const rel of relationships) {
    linkedCiIds.add(rel.sourceId);
    linkedCiIds.add(rel.targetId);
  }

  let verifiedRaw = 0;
  let partialRaw = 0;
  let incompleteRaw = 0;
  let ownedCount = 0;
  let operationalCount = 0;
  let linkedCount = 0;
  let discoveryAttributedCount = 0;

  for (const ci of relevantCis) {
    const hasOwner = Boolean(ci.owner && ci.owner.trim() && ci.owner !== 'Unassigned');
    const isOperational = ci.status === 'operational';
    const hasRel = linkedCiIds.has(ci.id);
    const hasEnvOrCrit = Boolean(ci.environment && ci.environment !== 'unspecified') || Boolean(ci.criticality);

    if (hasOwner) ownedCount += 1;
    if (isOperational) operationalCount += 1;
    if (hasRel) linkedCount += 1;
    if (ci.discoverySource && ci.discoverySource !== 'Manual') discoveryAttributedCount += 1;

    // Foundation objects do not require cmdb_rel_ci edges; CMDB and CSDM service layers do.
    const verifiedCriterion =
      bundleKey === 'csdm_foundation'
        ? hasOwner && isOperational && hasEnvOrCrit
        : hasOwner && isOperational && hasRel;

    if (verifiedCriterion) {
      verifiedRaw += 1;
    } else if (hasOwner || isOperational || hasRel) {
      partialRaw += 1;
    } else {
      incompleteRaw += 1;
    }
  }

  const [verifiedPct, partialPct, incompletePct] = largestRemainderPercentages([
    verifiedRaw,
    partialRaw,
    incompleteRaw,
  ]);

  const cells: WaffleCell[] = [];
  if (total === 0) {
    for (let i = 0; i < 100; i += 1) {
      cells.push({ id: i, type: 'empty' });
    }
  } else {
    for (let i = 0; i < 100; i += 1) {
      if (i < verifiedPct) {
        cells.push({ id: i, type: 'verified' });
      } else if (i < verifiedPct + partialPct) {
        cells.push({ id: i, type: 'partial' });
      } else {
        cells.push({ id: i, type: 'incomplete' });
      }
    }
  }

  const ownerCoveragePct = total > 0 ? Math.round((ownedCount / total) * 100) : 0;
  const linkedCoveragePct = total > 0 ? Math.round((linkedCount / total) * 100) : 0;
  const operationalCoveragePct = total > 0 ? Math.round((operationalCount / total) * 100) : 0;
  const discoveryPct = total > 0 ? Math.round((discoveryAttributedCount / total) * 100) : 0;

  const strengths: BundleStrengthItem[] = [];
  const weaknesses: BundleWeaknessItem[] = [];

  if (total > 0) {
    if (verifiedPct >= 65) {
      strengths.push({
        title: 'Strong CSDM Verification Posture',
        metric: `${verifiedPct}% verified`,
        detail: `${verifiedRaw} of ${total} live CIs satisfy operational status, owner attribution and relationship checks.`,
      });
    }
    if (ownerCoveragePct >= 75) {
      strengths.push({
        title: 'Clear Accountability & Owner Coverage',
        metric: `${ownerCoveragePct}% owned`,
        detail: `Ownership correlation covers ${ownedCount} of ${total} configuration items without exposing raw PII.`,
      });
    }
    if (linkedCoveragePct >= 65 && bundleKey !== 'csdm_foundation') {
      strengths.push({
        title: 'Connected CSDM Dependency Graph',
        metric: `${linkedCoveragePct}% linked`,
        detail: `${linkedCount} CIs participate in cmdb_rel_ci lineage for blast radius impact tracing.`,
      });
    }
    if (discoveryPct >= 60) {
      strengths.push({
        title: 'Automated Discovery Attribution',
        metric: `${discoveryPct}% discovered`,
        detail: `${discoveryAttributedCount} CIs report automated discovery or ServiceGraph sources.`,
      });
    }
  }

  const populatedFoundation = discoveredFoundationTables.filter(
    (t) => t.status === 'synced' && t.recordCount > 0,
  );
  if (populatedFoundation.length >= 3) {
    strengths.push({
      title: 'Foundation Reference Hygiene',
      metric: `${populatedFoundation.length} tables active`,
      detail: `Populated foundation tables (${populatedFoundation.slice(0, 3).map((t) => t.name).join(', ')}) anchor CSDM L0.`,
    });
  }
  if (discoveredCustomTables.length > 0) {
    strengths.push({
      title: 'Custom Schema Extensions Tracked',
      metric: `${discoveredCustomTables.length} u_* tables`,
      detail: `Custom tables are registered in discovered_schema_registry with compact JSONB telemetry profiles.`,
    });
  }

  if (total > 0) {
    const unownedCount = total - ownedCount;
    if (unownedCount > 0) {
      weaknesses.push({
        title: 'Unowned / Ghost CIs Present',
        metric: `${unownedCount} unowned (${100 - ownerCoveragePct}%)`,
        severity: ownerCoveragePct < 60 ? 'critical' : 'warning',
        remediation: 'Enable ServiceNow CMDB Data Manager ownership certification and populate owned_by or support_group.',
      });
    }
    const unlinkedCount = total - linkedCount;
    if (bundleKey !== 'csdm_foundation' && unlinkedCount > 0) {
      weaknesses.push({
        title: 'Orphaned CIs Lacking Cross-Tier Lineage',
        metric: `${unlinkedCount} unlinked (${100 - linkedCoveragePct}%)`,
        severity: linkedCoveragePct < 50 ? 'critical' : 'warning',
        remediation: 'Map cmdb_rel_ci upstream and downstream relationships via Service Mapping or IRE.',
      });
    }
    const nonOperationalCount = total - operationalCount;
    if (nonOperationalCount > 0) {
      weaknesses.push({
        title: 'Non-Operational or Degraded CIs',
        metric: `${nonOperationalCount} CIs (${100 - operationalCoveragePct}%)`,
        severity: operationalCoveragePct < 70 ? 'critical' : 'warning',
        remediation: 'Reconcile stale or retired records through active cmdb_data_management_policy retirement rules.',
      });
    }
  } else {
    weaknesses.push({
      title: 'No Live CIs Loaded for This Bundle',
      metric: '0 CIs in scope',
      severity: 'warning',
      remediation: 'Connect a ServiceNow instance or trigger a Zero-Copy scan to populate live verification scores.',
    });
  }

  const missingBundleTables = bundleTables.filter((bt) => {
    const ingested = tableMap.get(bt.name.toLowerCase());
    return ingested && ingested.status === 'synced' && ingested.recordCount === 0;
  });
  if (missingBundleTables.length > 0) {
    weaknesses.push({
      title: 'Empty Registered Schema Tables',
      metric: `${missingBundleTables.length} tables at 0 rows`,
      severity: 'warning',
      remediation: `Verify discovery probes and ACL access for ${missingBundleTables.slice(0, 3).map((t) => t.name).join(', ')}.`,
    });
  }

  if (strengths.length === 0 && total > 0) {
    strengths.push({
      title: 'Baseline CMDB Telemetry Captured',
      metric: `${total} live CIs`,
      detail: 'Live CI telemetry is ingested with tenant-salted PII tokenization across all attributes.',
    });
  }

  let grade: BundleWaffleAnalysisResult['grade'] = 'N/A';
  if (total > 0) {
    if (verifiedPct >= 85) grade = 'A';
    else if (verifiedPct >= 70) grade = 'B';
    else if (verifiedPct >= 50) grade = 'C';
    else grade = 'D';
  }

  const summary =
    total === 0
      ? 'Connect a ServiceNow instance to generate live verification strength and weakness diagnostics.'
      : `Grade ${grade}: ${verifiedPct}% fully verified (${ownerCoveragePct}% owned, ${operationalCoveragePct}% operational${bundleKey === 'csdm_foundation' ? '' : `, ${linkedCoveragePct}% linked`}).`;

  return {
    total,
    verifiedRaw,
    partialRaw,
    incompleteRaw,
    verifiedPct,
    partialPct,
    incompletePct,
    cells,
    grade,
    summary,
    ownerCoveragePct,
    linkedCoveragePct,
    operationalCoveragePct,
    discoveredCustomTables,
    discoveredFoundationTables,
    populatedBundleTablesCount,
    scannedBundleTablesCount,
    totalLiveTableRows,
    strengths: strengths.slice(0, 4),
    weaknesses: weaknesses.slice(0, 4),
  };
}
