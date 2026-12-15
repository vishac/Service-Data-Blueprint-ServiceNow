/**
 * ServiceNow Brazil Release & Embedded AI Capabilities Registry
 *
 * Keeps our independent assurance & multi-instance intelligence aligned with ServiceNow's
 * latest release (Brazil, 2026): ServiceNow Otto (Now Assist for CMDB), Super Intelligence
 * Control Tower (SICT), Dynamic IRE, CMDB Workspace consolidation (Service Graph Workspace
 * deprecated), Service Instance creation wizard, Life Cycle sync and Workflow Data Fabric
 * Zero Copy connectors.
 */
import type { PdiConfig, PdiOperationalData } from '../types/csdm';

export type ServiceNowReleaseFamily =
  | 'Tokyo'
  | 'Utah'
  | 'Vancouver'
  | 'Washington DC'
  | 'Xanadu'
  | 'Yokohama'
  | 'Zurich'
  | 'Australia'
  | 'Brazil'
  | 'Post-Brazil'
  | 'Unknown';

export interface ReleaseCapabilitiesProfile {
  family: ServiceNowReleaseFamily;
  isBrazilOrLater: boolean;
  postXanaduLifecycleCutoff: boolean;
  serviceInstanceUiAvailable: boolean;
  serviceGraphWorkspaceDeprecated: boolean;
  dynamicIreAvailable: boolean;
  sictAvailable: boolean;
  ottoCmdbAgentsAvailable: boolean;
}

export interface NativeAiCapabilityItem {
  id: string;
  name: string;
  brand: 'ServiceNow Otto / CMDB' | 'Super Intelligence Control Tower (SICT)' | 'CMDB Workspace & IRE' | 'CSDM & Workflow Data Fabric';
  minRelease: 'Xanadu' | 'Yokohama' | 'Zurich' | 'Australia' | 'Brazil';
  description: string;
  indicatorTables: string[];
  ourDifferentiatedValue: string;
}

export interface InstanceBrazilAssessment {
  profile: ReleaseCapabilitiesProfile;
  capabilities: Array<
    NativeAiCapabilityItem & {
      releaseSupported: boolean;
      instanceEvidenceStatus: 'active_in_instance' | 'table_reachable_empty' | 'not_detected_or_unscanned' | 'release_upgrade_needed';
      evidenceNote: string;
    }
  >;
  nativeCoverageCount: number;
  customGapFillAreas: string[];
}

function detectReleaseName(versionStr?: string): ServiceNowReleaseFamily {
  const v = (versionStr || '').toLowerCase();
  if (v.includes('brazil')) return 'Brazil';
  if (v.includes('australia')) return 'Australia';
  if (v.includes('zurich')) return 'Zurich';
  if (v.includes('yokohama')) return 'Yokohama';
  if (v.includes('xanadu')) return 'Xanadu';
  if (v.includes('washington')) return 'Washington DC';
  if (v.includes('vancouver')) return 'Vancouver';
  if (v.includes('utah')) return 'Utah';
  if (v.includes('tokyo')) return 'Tokyo';
  return 'Unknown';
}

export function detectBrazilReleaseProfile(versionStr?: string): ReleaseCapabilitiesProfile {
  const family = detectReleaseName(versionStr);
  const order = RELEASE_ORDER[family];
  const isBrazilOrLater = order >= RELEASE_ORDER.Brazil;
  const postXanaduLifecycleCutoff = order >= RELEASE_ORDER.Yokohama;

  return {
    family,
    isBrazilOrLater,
    postXanaduLifecycleCutoff,
    serviceInstanceUiAvailable: isBrazilOrLater,
    serviceGraphWorkspaceDeprecated: isBrazilOrLater,
    dynamicIreAvailable: isBrazilOrLater,
    sictAvailable: isBrazilOrLater,
    ottoCmdbAgentsAvailable: order >= RELEASE_ORDER.Zurich,
  };
}

export const SERVICENOW_BRAZIL_AI_CAPABILITIES: NativeAiCapabilityItem[] = [
  {
    id: 'otto-ci-summary-search',
    name: 'CI Summarization & MCP Multi-Table Search AI Agents',
    brand: 'ServiceNow Otto / CMDB',
    minRelease: 'Zurich',
    description:
      'Summarizes CI attributes, dependencies and services; executes natural-language multi-table CMDB joins via Model Context Protocol (MCP).',
    indicatorTables: ['cmdb_ci', 'cmdb_rel_ci'],
    ourDifferentiatedValue:
      'We do not rebuild single-CI search; we mine cross-instance trends, MTTR deltas and RBAC-scoped executive KPIs with explicit formulas.',
  },
  {
    id: 'otto-ba-to-infra-specialist',
    name: 'CSDM Business Application to Infrastructure AI Specialist',
    brand: 'ServiceNow Otto / CMDB',
    minRelease: 'Brazil',
    description:
      'Analyzes and maps Business Applications to underlying infrastructure using CSDM Uses::Used by relationships.',
    indicatorTables: ['cmdb_ci_business_app', 'cmdb_rel_ci'],
    ourDifferentiatedValue:
      'Monitors paper-vs-product relationship drift (Consumes::Consumed by vs Uses::Used by) across multi-release estates before workflows break.',
  },
  {
    id: 'otto-dedup-dynamic-ire',
    name: 'Duplicate CI Remediation Agent & Dynamic IRE',
    brand: 'CMDB Workspace & IRE',
    minRelease: 'Brazil',
    description:
      'AI-assisted duplicate merge recommendations plus Dynamic IRE for multi-source hardware conflicts (with simulation mode); Service Graph Workspace absorbed into CMDB Workspace.',
    indicatorTables: ['reconcile_duplicate_task', 'duplicate_audit_result', 'cmdb_identifier'],
    ourDifferentiatedValue:
      'Adds cross-source flip-flop ledgers, SGC import failure mining and human-gated remediation workflows tied to ITSM impact.',
  },
  {
    id: 'otto-lifecycle-ownership-cert',
    name: 'Life Cycle, Ownership & Attestation Manager AI Agents',
    brand: 'ServiceNow Otto / CMDB',
    minRelease: 'Brazil',
    description:
      'Native Brazil agents & wizards for Service Instances, Life Cycle Stage/Status migration & sync across Asset/CI/IBI, Data Ownership and Certification.',
    indicatorTables: ['life_cycle_stage', 'life_cycle_stage_status', 'life_cycle_mapping', 'cert_task'],
    ourDifferentiatedValue:
      'Correlates sys_user active status, incident resolver hops, change implementers and legacy script dependencies before enabling PI 2.0 sync.',
  },
  {
    id: 'otto-sgc-diagnosis',
    name: 'Service Graph Connector (SGC) Diagnosis & CI Creator Agents',
    brand: 'ServiceNow Otto / CMDB',
    minRelease: 'Zurich',
    description:
      'Diagnoses failed SGC import set payloads in CMDB Workspace and guides compliant CI creation.',
    indicatorTables: ['sys_object_source', 'discovery_status'],
    ourDifferentiatedValue:
      'Computes multi-source reliability scoring across SCCM, Intune, Cloud and Discovery feeds and links ingestion gaps to incident blind spots.',
  },
  {
    id: 'sict-ai-governance',
    name: 'Super Intelligence Control Tower (SICT) & AI Guardian',
    brand: 'Super Intelligence Control Tower (SICT)',
    minRelease: 'Brazil',
    description:
      'Unified AI inventory (models, datasets, prompts, hyperscalers), AI Guardian guardrails, EU AI Act & NIST AI RMF compliance scoring and Agent Studio deny-by-default MCP/A2A ACLs.',
    indicatorTables: ['cmdb_ci_appl_ai_application', 'cmdb_ci_function_ai', 'alm_ai_system_digital_asset'],
    ourDifferentiatedValue:
      'Provides independent Big-4 assurance over SICT/AI assets, cross-checking EU AI Act Art. 12/14 human oversight, DORA, NIS2 and GDPR together.',
  },
  {
    id: 'wdf-zero-copy',
    name: 'Workflow Data Fabric Zero Copy REST Connectors',
    brand: 'CSDM & Workflow Data Fabric',
    minRelease: 'Brazil',
    description:
      'Generic metadata REST connectors with filter/limit/groupBy pushdown and personal authentication for Databricks/Snowflake.',
    indicatorTables: ['sn_getwell_csdm_score', 'sn_getwell_metric'],
    ourDifferentiatedValue:
      'Runs stateless zero-copy Aggregate API assessments into Azure PostgreSQL daily/weekly/monthly trend tables without storing raw client PII.',
  },
];

const RELEASE_ORDER: Record<ServiceNowReleaseFamily, number> = {
  Unknown: 0,
  Tokyo: 1,
  Utah: 2,
  Vancouver: 3,
  'Washington DC': 4,
  Xanadu: 5,
  Yokohama: 6,
  Zurich: 7,
  Australia: 8,
  Brazil: 9,
  'Post-Brazil': 10,
};

export function assessInstanceBrazilCapabilities(
  pdiConfig: PdiConfig,
  _operationalData?: PdiOperationalData,
): InstanceBrazilAssessment {
  const profile = detectBrazilReleaseProfile(pdiConfig.version);
  const currentOrder = RELEASE_ORDER[profile.family];
  const tableMap = new Map(pdiConfig.ingestedTables.map((t) => [t.name.toLowerCase(), t]));

  const capabilities = SERVICENOW_BRAZIL_AI_CAPABILITIES.map((cap) => {
    const minOrder = RELEASE_ORDER[cap.minRelease];
    const releaseSupported = currentOrder === 0 ? false : currentOrder >= minOrder;

    const matchedTables = cap.indicatorTables
      .map((name) => ({ name, rec: tableMap.get(name.toLowerCase()) }))
      .filter((x) => Boolean(x.rec));

    const populated = matchedTables.filter(
      (x) => x.rec && (x.rec.recordCount > 0 || x.rec.reachability === 'reachable_populated'),
    );
    const reachable = matchedTables.filter(
      (x) =>
        x.rec &&
        (x.rec.reachability === 'reachable_populated' ||
          x.rec.reachability === 'reachable_empty' ||
          x.rec.status === 'synced'),
    );

    let instanceEvidenceStatus: 'active_in_instance' | 'table_reachable_empty' | 'not_detected_or_unscanned' | 'release_upgrade_needed';
    let evidenceNote: string;

    if (profile.family !== 'Unknown' && !releaseSupported) {
      instanceEvidenceStatus = 'release_upgrade_needed';
      evidenceNote = `Instance is ${profile.family}; requires ${cap.minRelease}+.`;
    } else if (populated.length > 0) {
      instanceEvidenceStatus = 'active_in_instance';
      evidenceNote = `Active data detected in ${populated.map((p) => `${p.name} (${p.rec?.recordCount ?? 0})`).join(', ')}.`;
    } else if (reachable.length > 0) {
      instanceEvidenceStatus = 'table_reachable_empty';
      evidenceNote = `Schema reachable (${reachable.map((r) => r.name).join(', ')}) with 0 rows synced.`;
    } else {
      instanceEvidenceStatus = 'not_detected_or_unscanned';
      evidenceNote = pdiConfig.connected
        ? `Indicator tables (${cap.indicatorTables.join(', ')}) not yet populated or ACL-restricted.`
        : 'Connect & scan an instance to verify release and plugin activation.';
    }

    return {
      ...cap,
      releaseSupported,
      instanceEvidenceStatus,
      evidenceNote,
    };
  });

  const nativeCoverageCount = capabilities.filter((c) => c.instanceEvidenceStatus === 'active_in_instance').length;

  return {
    profile,
    capabilities,
    nativeCoverageCount,
    customGapFillAreas: [
      'Independent multi-instance daily/weekly/monthly trend benchmarking in Azure PostgreSQL',
      'Joint cross-mining across CMDB, Service Mapping, SGC, sys_user, Incidents, Changes & Problems',
      'Explicit formula provenance & RBAC-filtered KPI dashboard (Actual vs AI-Estimated)',
      'DORA, NIS2, GDPR & EU AI Act Art. 12/14 human-oversight audit trails & Big-4 multi-agent debate',
    ],
  };
}
