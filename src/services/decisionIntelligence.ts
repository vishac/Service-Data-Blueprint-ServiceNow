import {
  CiRelationship,
  ConfigurationItem,
  CsdmVersion,
  DataManagerPolicy,
  DeDuplicationTask,
  DecisionIntelligenceGap,
  DecisionIntelligenceInput,
  DecisionIntelligenceKpi,
  DecisionIntelligenceTargetStage,
  DecisionIntelligenceTier,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm';
import { CustomerScenarioRecord, CustomerTableExceptionRecord } from '../types/enterprise';
import { analyzeCsdm4To5Migration } from './csdmMigrationAnalyzer';

interface BuildDecisionIntelligenceParams {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies: DataManagerPolicy[];
  pdiConfig: PdiConfig;
  operationalData: PdiOperationalData;
  requestedTier?: DecisionIntelligenceTier;
  targetStage?: DecisionIntelligenceTargetStage;
  tableExceptions?: CustomerTableExceptionRecord[];
  scenarios?: CustomerScenarioRecord[];
  csdmVersion?: CsdmVersion;
}

function pct(num: number, den: number): number | null {
  if (den <= 0) return null;
  return Math.round((num / den) * 1000) / 10;
}

/**
 * Deterministically builds the 15-KPI (Strategic / Tactical / Operational + Administrator lens)
 * telemetry payload strictly from live ServiceNow PDI records plus Customer Table Exceptions.
 * Always exposes BOTH Raw KPI values and Exception-Adjusted KPI values. Never fabricates counts.
 */
export function buildDecisionIntelligencePayload({
  cis,
  relationships,
  healthIssues,
  dedupTasks,
  dataPolicies,
  pdiConfig,
  operationalData,
  requestedTier = 'ALL',
  targetStage = 'Walk',
  tableExceptions = [],
  scenarios = [],
  csdmVersion,
}: BuildDecisionIntelligenceParams): DecisionIntelligenceInput {
  const totalCis = cis.length;
  const connectedIds = new Set<string>();
  for (const r of relationships) {
    connectedIds.add(r.sourceId);
    connectedIds.add(r.targetId);
  }
  const ciById = new Map<string, ConfigurationItem>(cis.map((c) => [c.id, c]));

  const activeCsdmVersion: CsdmVersion =
    csdmVersion ||
    pdiConfig.frameworkDetection?.confirmedVersion ||
    pdiConfig.frameworkDetection?.detectedVersion ||
    'csdm5';

  const approvedExceptions = tableExceptions.filter(
    (ex) =>
      ex.status === 'approved' &&
      (ex.csdmVersion === 'both' || ex.csdmVersion === activeCsdmVersion),
  );
  const exemptedSet = new Set(approvedExceptions.map((ex) => ex.tableName));

  const tableMap = new Map(pdiConfig.ingestedTables.map((t) => [t.name, t]));
  const allSyncedTables = pdiConfig.ingestedTables.filter((t) => t.status === 'synced' && t.recordCount > 0);
  const availableTables = allSyncedTables.slice(0, 50).map((t) => ({
    name: t.name,
    module: t.module || 'csdm_cmdb',
    record_count: t.recordCount,
  }));

  const unavailableOrRestrictedTables = pdiConfig.ingestedTables
    .filter(
      (t) =>
        t.reachability === 'table_unavailable' ||
        t.reachability === 'acl_restricted' ||
        t.reachability === 'error' ||
        t.status === 'error',
    )
    .map((t) => ({
      name: t.name,
      reachability: t.reachability || 'error',
      reason: t.missingReason || t.errorMessage || 'Unavailable or ACL restricted',
      csdm_versions: t.csdmVersions,
      exempted: exemptedSet.has(t.name),
    }));

  const expectedGovernanceTables = [
    'core_company',
    'cmn_location',
    'cmn_cost_center',
    'cmdb_model',
    'sn_gf_goal',
    'sn_align_core_planning_item',
    'cmdb_ci_service_business',
    'cmdb_ci_business_app',
    'cmdb_ci_business_capability',
    'cmdb_ci_business_process',
    'cmdb_ci_information_object',
    'cmdb_ci_sdlc_component',
    'sn_sbom_doc',
    'sn_sbom_component',
    'cmdb_ci_appl_ai_application',
    'alm_ai_system_digital_asset',
    'cmdb_ci_function_ai',
    'service_offering',
    'sc_cat_item',
    'service_subscribe_sys_user',
    'service_subscribe_location',
    'cmdb_ci_service_technical',
    'cmdb_ci_service_discovered',
    'svc_ci_assoc',
    'cmdb_rel_ci',
    'reconcile_duplicate_task',
    'duplicate_audit_result',
    'cmdb_identifier',
    'cmdb_data_management_policy',
    'cmdb_health_scorecard',
    'cmdb_health_result',
    'cert_task',
    'incident',
    'change_request',
    'problem',
    'contract_sla',
    'kb_knowledge',
    'em_alert',
    'discovery_status',
    'sys_object_source',
    'alm_hardware',
    'fm_expense_line',
    'cmdb_sam_sw_install',
    'alm_license',
    'cmdb_ci_spkg',
  ];

  const missingOrEmptyTables = expectedGovernanceTables.filter((name) => {
    const t = tableMap.get(name);
    return !t || t.status !== 'synced' || t.recordCount === 0;
  });

  // Core counts from live PDI records
  const bizApps = cis.filter((c) => c.category === 'business_application');
  const bizAppsWithParentOrChildRel = bizApps.filter((c) => connectedIds.has(c.id));
  const cisWithCostCenterAndOwner = cis.filter((c) => Boolean(c.costCenter) && Boolean(c.owner));
  const cisWithCriticality = cis.filter((c) => c.criticality !== 'unspecified');
  const cisWithOwnerAndSupport = cis.filter((c) => Boolean(c.owner) && Boolean(c.supportGroup));
  const cisWithSupportAndSource = cis.filter((c) => Boolean(c.supportGroup) && Boolean(c.discoverySource));
  const cisWithAutomatedSource = cis.filter(
    (c) =>
      Boolean(c.discoverySource) &&
      !c.discoverySource!.toLowerCase().includes('manual'),
  );
  const orphanCis = cis.filter((c) => !connectedIds.has(c.id));
  const staleCis = cis.filter((c) => (c.lastDiscoveredDaysAgo ?? 0) > 90);
  const cisWithMandatoryFields = cis.filter(
    (c) =>
      Boolean(c.owner) &&
      Boolean(c.supportGroup) &&
      c.environment !== 'unspecified' &&
      c.criticality !== 'unspecified',
  );

  // Cross-tier Design -> Manage Technical Services / Service Delivery -> Sell/Consume traversal
  const designConnectedToServices = bizApps.filter((ba) =>
    relationships.some((r) => {
      if (r.sourceId !== ba.id && r.targetId !== ba.id) return false;
      const other = ciById.get(r.sourceId === ba.id ? r.targetId : r.sourceId);
      return other && (other.domain === 'manage_technical_services' || other.domain === 'sell_consume');
    }),
  );

  // Cross-supplier relationships (edges between CIs with different discovery sources)
  const crossSourceEdges = relationships.filter((r) => {
    const s = ciById.get(r.sourceId);
    const t = ciById.get(r.targetId);
    return s && t && s.discoverySource && t.discoverySource && s.discoverySource !== t.discoverySource;
  });

  // ITSM / ITOM / HAM / SAM / Knowledge metrics
  const incidents = operationalData.incidents;
  const changes = operationalData.changes;
  const problems = operationalData.problems;
  const alerts = operationalData.alerts;
  const assets = operationalData.assets;
  const swInstalls = operationalData.softwareInstalls;
  const licenses = operationalData.licenses;
  const knowledgeArticles = operationalData.knowledgeArticles || [];
  const locations = operationalData.locations || [];
  const subscribers = operationalData.subscribers || [];

  const incidentsWithCi = incidents.filter((i) => Boolean(i.cmdbCiId));
  const changesWithCi = changes.filter((c) => Boolean(c.cmdbCiId));
  const itsmLinkedPct = pct(
    incidentsWithCi.length + changesWithCi.length,
    incidents.length + changes.length,
  );

  const assetsLinkedToCi = assets.filter((a) => Boolean(a.ciId));
  const samEntitledCount = licenses.filter((l) => l.purchasedRights > 0).length;
  const alertsBoundToSyncedCi = alerts.filter((a) => Boolean(a.cmdbCiId) && ciById.has(a.cmdbCiId!));

  const infoObjects = cis.filter(
    (c) => c.category === 'information_object' || c.category === 'database' || c.category === 'database_cluster',
  );
  const infoObjectsWithLineage = infoObjects.filter((c) => connectedIds.has(c.id));

  const openDedupCount =
    operationalData.liveAggregates?.reconcileDuplicateTaskOpen ??
    dedupTasks.filter((t) => t.state === 'open').length;
  const totalDedupCount =
    operationalData.liveAggregates?.reconcileDuplicateTaskTotal ?? dedupTasks.length;
  const activePoliciesCount = dataPolicies.filter((p) => p.active).length;

  const completenessScore = pct(cisWithMandatoryFields.length, totalCis);
  const orphanFreeScore = pct(totalCis - orphanCis.length, totalCis);
  const freshnessScore = pct(totalCis - staleCis.length, totalCis);
  const threeCsComposite =
    completenessScore !== null && orphanFreeScore !== null && freshnessScore !== null
      ? Math.round(((completenessScore + orphanFreeScore + freshnessScore) / 3) * 10) / 10
      : null;

  const findExemptionsForKpi = (kpiId: string, tables: string[]) => {
    const matched = new Set<string>();
    for (const ex of approvedExceptions) {
      if (tables.includes(ex.tableName) || ex.affectedKpiIds.includes(kpiId)) {
        matched.add(ex.tableName);
      }
    }
    return Array.from(matched);
  };

  const str01Val = pct(bizAppsWithParentOrChildRel.length, bizApps.length);
  const str02Val = pct(cisWithCostCenterAndOwner.length, totalCis);
  const str02OwnerOnlyVal = pct(cis.filter((c) => Boolean(c.owner)).length, totalCis);
  const critPct = pct(cisWithCriticality.length, totalCis);
  const sbomPresent =
    (tableMap.get('sn_sbom_doc')?.recordCount ?? 0) > 0 ||
    (tableMap.get('sn_sbom_component')?.recordCount ?? 0) > 0;
  const str03RawVal = sbomPresent && critPct !== null ? critPct : null;
  const str04Val = pct(cisWithOwnerAndSupport.length, totalCis);
  const str05Val = pct(cisWithSupportAndSource.length, totalCis);
  const tac01Val = pct(designConnectedToServices.length, bizApps.length);
  const tac04Val = pct(assetsLinkedToCi.length, assets.length);
  const tac05Val = pct(infoObjectsWithLineage.length, infoObjects.length);
  const ops01RawVal =
    operationalData.healthScorecard3CsAvg !== null &&
    operationalData.healthScorecard3CsAvg !== undefined
      ? operationalData.healthScorecard3CsAvg
      : threeCsComposite;
  const ops02Val = pct(cisWithAutomatedSource.length, totalCis);
  const ops05Val = pct(
    alertsBoundToSyncedCi.length + incidents.filter((i) => i.cmdbCiId && ciById.has(i.cmdbCiId)).length,
    alerts.length + incidents.length,
  );

  const rawKpis: DecisionIntelligenceKpi[] = [
    // ================= STRATEGIC =================
    {
      kpi_id: 'STR-01',
      governance_tier: 'Strategic',
      persona: 'CxO / VP Enterprise Architecture',
      domain_pillar: 'CSDM Design & Sell/Consume Portfolio Alignment',
      kpi_name: 'Portfolio & Business Application CSDM Alignment (%)',
      current_value: str01Val,
      raw_value: str01Val,
      unit: '%',
      data_status: bizApps.length > 0 ? 'measured' : 'insufficient_data',
      target_crawl: '25% mapped',
      target_walk: '60% mapped',
      target_run: '85% mapped',
      target_fly: '95%+ mapped to capabilities & services',
      primary_tables: ['cmdb_ci_business_app', 'cmdb_ci_business_capability', 'cmdb_ci_service_business', 'sn_gf_goal', 'cmdb_rel_ci'],
      key_columns_and_rels: ['owned_by', 'busines_criticality', 'cmdb_rel_ci (Consumes / Provides)'],
      notes:
        bizApps.length === 0
          ? '0 records found in cmdb_ci_business_app; capability table cmdb_ci_business_capability status: ' +
            (tableMap.get('cmdb_ci_business_capability')?.recordCount ?? 0) + ' rows.'
          : `${bizAppsWithParentOrChildRel.length} of ${bizApps.length} Business Applications participate in cmdb_rel_ci. sn_gf_goal=${tableMap.get('sn_gf_goal')?.recordCount ?? 0} rows.`,
    },
    {
      kpi_id: 'STR-02',
      governance_tier: 'Strategic',
      persona: 'CFO / FinOps Lead',
      domain_pillar: 'Unit Economics & Cost-Center Attribution',
      kpi_name: 'Cost-Center & Owner Attribution Coverage (%)',
      current_value: str02Val,
      raw_value: str02Val,
      unit: '%',
      data_status: totalCis > 0 ? 'partial' : 'insufficient_data',
      target_crawl: '30% attributed',
      target_walk: '65% attributed',
      target_run: '90% attributed',
      target_fly: '98% with TCO / chargeback',
      primary_tables: ['cmdb_ci', 'svc_ci_assoc', 'cmn_cost_center', 'fm_expense_line', 'alm_asset'],
      key_columns_and_rels: ['cost_center', 'owned_by', 'svc_ci_assoc.ci_id', 'fm_expense_line.ci'],
      notes:
        `Measured cost_center + owned_by attribution across ${totalCis} CIs (${cisWithCostCenterAndOwner.length} populated). cmn_cost_center=${tableMap.get('cmn_cost_center')?.recordCount ?? 0} rows, svc_ci_assoc=${tableMap.get('svc_ci_assoc')?.recordCount ?? 0} rows, fm_expense_line=${tableMap.get('fm_expense_line')?.recordCount ?? 0} rows.`,
    },
    {
      kpi_id: 'STR-03',
      governance_tier: 'Strategic',
      persona: 'CISO / Chief Risk Officer',
      domain_pillar: 'Regulatory, Cyber Criticality & SBOM Exposure',
      kpi_name: 'Criticality Classification & SBOM Exposure Coverage (%)',
      current_value: str03RawVal,
      raw_value: str03RawVal,
      unit: '%',
      data_status: str03RawVal !== null ? 'measured' : 'insufficient_data',
      target_crawl: '50% criticality tagged',
      target_walk: '80% criticality + EOL tracked',
      target_run: '95% with vulnerability & SBOM linkage',
      target_fly: '100% continuous SBOM/SecOps correlation',
      primary_tables: ['cmdb_ci', 'cmdb_ci_spkg', 'sn_sbom_doc', 'sn_sbom_component'],
      key_columns_and_rels: ['busines_criticality', 'cmdb_ci_spkg', 'sn_sbom_doc', 'sn_sbom_component'],
      notes:
        `Criticality is populated on ${cisWithCriticality.length}/${totalCis} CIs (${critPct ?? 0}%), cmdb_ci_spkg=${tableMap.get('cmdb_ci_spkg')?.recordCount ?? 0} rows, sn_sbom_doc=${tableMap.get('sn_sbom_doc')?.recordCount ?? 0} rows (${tableMap.get('sn_sbom_doc')?.reachability ?? tableMap.get('sn_sbom_doc')?.status ?? 'unscanned'}), sn_sbom_component=${tableMap.get('sn_sbom_component')?.recordCount ?? 0} rows.`,
    },
    {
      kpi_id: 'STR-04',
      governance_tier: 'Strategic',
      persona: 'Chief AI Officer',
      domain_pillar: 'AI System Governance & Anti-AI-Abdication Readiness',
      kpi_name: 'AI Governance Ownership & Lineage Readiness (%)',
      current_value: str04Val,
      raw_value: str04Val,
      unit: '%',
      data_status: totalCis > 0 ? 'partial' : 'insufficient_data',
      target_crawl: '50% human owner + support group',
      target_walk: '75% accountable ownership + data lineage',
      target_run: '90% governed AI assets registered',
      target_fly: '98% automated policy & audit trails',
      primary_tables: ['cmdb_ci', 'cmdb_ci_business_app', 'cmdb_ci_appl_ai_application', 'alm_ai_system_digital_asset', 'cmdb_ci_function_ai'],
      key_columns_and_rels: ['owned_by', 'support_group', 'cmdb_ci_information_object'],
      notes:
        `Human accountability proxy (owned_by + support_group) is ${cisWithOwnerAndSupport.length}/${totalCis} CIs. CSDM 5 AI classes: cmdb_ci_appl_ai_application=${tableMap.get('cmdb_ci_appl_ai_application')?.recordCount ?? 0} rows, alm_ai_system_digital_asset=${tableMap.get('alm_ai_system_digital_asset')?.recordCount ?? 0} rows, cmdb_ci_function_ai=${tableMap.get('cmdb_ci_function_ai')?.recordCount ?? 0} rows.`,
    },
    {
      kpi_id: 'STR-05',
      governance_tier: 'Strategic',
      persona: 'Vendor & Retained Org Lead (SIAM)',
      domain_pillar: 'Multi-Supplier Service & Data Accountability',
      kpi_name: 'Retained Org & Supplier Feed Attribution (%)',
      current_value: str05Val,
      raw_value: str05Val,
      unit: '%',
      data_status: totalCis > 0 ? 'measured' : 'insufficient_data',
      target_crawl: '40% attributed',
      target_walk: '70% attributed',
      target_run: '90% attributed',
      target_fly: '98% with SLA/XLA binding',
      primary_tables: ['cmdb_ci', 'sys_user_group', 'service_offering', 'contract_sla', 'core_company'],
      key_columns_and_rels: ['support_group', 'discovery_source', 'contract_sla'],
      notes:
        `${cisWithSupportAndSource.length} of ${totalCis} CIs have both support_group and discovery_source populated. contract_sla=${tableMap.get('contract_sla')?.recordCount ?? 0} rows, core_company=${tableMap.get('core_company')?.recordCount ?? 0} rows.`,
    },

    // ================= TACTICAL =================
    {
      kpi_id: 'TAC-01',
      governance_tier: 'Tactical',
      persona: 'Digital Product / Service Owner',
      domain_pillar: 'CSDM End-to-End Domain Traversal',
      kpi_name: 'Design-to-Service Domain Traversal (%)',
      current_value: tac01Val,
      raw_value: tac01Val,
      unit: '%',
      data_status: bizApps.length > 0 ? 'measured' : 'insufficient_data',
      target_crawl: '20% linked',
      target_walk: '55% linked',
      target_run: '85% linked',
      target_fly: '95% full Sell/Consume -> Operate chain',
      primary_tables: ['cmdb_ci_business_app', 'cmdb_ci_service_discovered', 'cmdb_ci_service_technical', 'cmdb_rel_ci'],
      key_columns_and_rels: ['cmdb_rel_ci (Consumes::Consumed by, Depends on::Used by)'],
      notes:
        bizApps.length === 0
          ? 'No Business Applications (cmdb_ci_business_app) synced to evaluate Design-to-Service traversal.'
          : `${designConnectedToServices.length} of ${bizApps.length} Business Applications connect to Technical/Application/Business Services.`,
    },
    {
      kpi_id: 'TAC-02',
      governance_tier: 'Tactical',
      persona: 'SIAM Service Integrator',
      domain_pillar: 'Cross-Supplier Dependency Mapping',
      kpi_name: 'Mapped Graph Connectivity vs. Orphan Ratio (%)',
      current_value: orphanFreeScore,
      raw_value: orphanFreeScore,
      unit: '%',
      data_status: totalCis > 0 ? 'measured' : 'insufficient_data',
      target_crawl: '40% non-orphan',
      target_walk: '75% non-orphan',
      target_run: '90% non-orphan',
      target_fly: '98% cross-supplier mapped',
      primary_tables: ['cmdb_ci', 'cmdb_rel_ci', 'cmdb_rel_type'],
      key_columns_and_rels: ['parent', 'child', 'type', 'discovery_source'],
      notes:
        `${relationships.length} cmdb_rel_ci edges mapped across ${totalCis} CIs (${orphanCis.length} orphan CIs; ${crossSourceEdges.length} cross-discovery-source edges).`,
    },
    {
      kpi_id: 'TAC-03',
      governance_tier: 'Tactical',
      persona: 'Change Enablement Manager',
      domain_pillar: 'ITSM Change, Incident, Problem & Knowledge Service Awareness',
      kpi_name: 'Change & Incident CI Association Rate (%)',
      current_value: itsmLinkedPct,
      raw_value: itsmLinkedPct,
      unit: '%',
      data_status: incidents.length + changes.length > 0 ? 'measured' : 'insufficient_data',
      target_crawl: '50% CI linked',
      target_walk: '75% CI linked',
      target_run: '90% CI + Service linked',
      target_fly: '98% automated Change Risk calculation',
      primary_tables: ['change_request', 'incident', 'problem', 'cmdb_ci_outage', 'kb_knowledge'],
      key_columns_and_rels: ['cmdb_ci', 'business_service', 'caused_by', 'kb_knowledge.cmdb_ci'],
      notes:
        incidents.length + changes.length === 0
          ? '0 records found in incident and change_request tables.'
          : `${incidentsWithCi.length}/${incidents.length} incidents, ${changesWithCi.length}/${changes.length} changes, ${problems.length} problems and ${knowledgeArticles.length} KB runbooks evaluated.`,
    },
    {
      kpi_id: 'TAC-04',
      governance_tier: 'Tactical',
      persona: 'IT Asset & Software Manager (HAM / SAM)',
      domain_pillar: 'Asset-to-CI & Entitlement Reconciliation',
      kpi_name: 'Hardware Asset to CMDB CI Linkage (%)',
      current_value: tac04Val,
      raw_value: tac04Val,
      unit: '%',
      data_status: assets.length > 0 ? 'measured' : 'insufficient_data',
      target_crawl: '50% asset-CI linked',
      target_walk: '80% linked',
      target_run: '95% linked + SAM reconciled',
      target_fly: '99% automated HAM/SAM lifecycle',
      primary_tables: ['alm_hardware', 'alm_asset', 'cmdb_sam_sw_install', 'alm_license'],
      key_columns_and_rels: ['alm_hardware.ci', 'serial_number', 'purchased_rights', 'allocated_rights'],
      notes:
        assets.length === 0
          ? `0 HAM asset records synced; SAM installs=${swInstalls.length}, SAM licenses=${samEntitledCount}.`
          : `${assetsLinkedToCi.length}/${assets.length} hardware/enterprise assets linked to CMDB CI. SAM installs=${swInstalls.length}, entitlements=${licenses.length}.`,
    },
    {
      kpi_id: 'TAC-05',
      governance_tier: 'Tactical',
      persona: 'AI Platform / MLOps Owner',
      domain_pillar: 'Data & Compute Lineage Coverage',
      kpi_name: 'Data Store & Information Object Dependency Lineage (%)',
      current_value: tac05Val,
      raw_value: tac05Val,
      unit: '%',
      data_status: infoObjects.length > 0 ? 'partial' : 'insufficient_data',
      target_crawl: '30% databases mapped',
      target_walk: '65% databases & info objects mapped',
      target_run: '85% full compute-to-data lineage',
      target_fly: '95% governed AI training/inference lineage',
      primary_tables: ['cmdb_ci_database', 'cmdb_ci_cloud_database', 'cmdb_ci_information_object', 'cmdb_ci_data_service_instance', 'cmdb_rel_ci'],
      key_columns_and_rels: ['cmdb_rel_ci', 'cmdb_ci_information_object'],
      notes:
        infoObjects.length === 0
          ? '0 database or information_object CIs synced in current PDI scope.'
          : `${infoObjectsWithLineage.length}/${infoObjects.length} data-layer CIs have cmdb_rel_ci lineage edges.`,
    },

    // ================= OPERATIONAL =================
    {
      kpi_id: 'OPS-01',
      governance_tier: 'Operational',
      persona: 'Configuration Manager',
      domain_pillar: 'CMDB 3Cs Health (Completeness, Correctness, Compliance)',
      kpi_name: 'CMDB 3Cs Composite Health Index (%)',
      current_value: ops01RawVal,
      raw_value: ops01RawVal,
      unit: '%',
      data_status: totalCis > 0 || operationalData.healthScorecard3CsAvg !== undefined ? 'measured' : 'insufficient_data',
      target_crawl: '55% 3Cs average',
      target_walk: '75% 3Cs average',
      target_run: '88% 3Cs average',
      target_fly: '95%+ continuous CMDB health',
      primary_tables: ['cmdb_health_scorecard', 'cmdb_health_result', 'cmdb_ci', 'cmdb_rel_ci'],
      key_columns_and_rels: ['cmdb_health_scorecard.score', 'owned_by', 'support_group', 'environment', 'busines_criticality', 'sys_updated_on'],
      notes:
        operationalData.healthScorecard3CsAvg !== null &&
        operationalData.healthScorecard3CsAvg !== undefined
          ? `Live cmdb_health_scorecard average=${operationalData.healthScorecard3CsAvg}% across ${operationalData.healthScorecardCount} rows. Synced CI 3Cs: Completeness=${completenessScore}%, Non-Orphan=${orphanFreeScore}%, Freshness=${freshnessScore}%.`
          : totalCis === 0
            ? 'No CIs synced to compute 3Cs health.'
            : `Completeness=${completenessScore}%, Non-Orphan=${orphanFreeScore}%, Freshness=${freshnessScore}%.`,
    },
    {
      kpi_id: 'OPS-02',
      governance_tier: 'Operational',
      persona: 'Discovery & Service Mapping Lead',
      domain_pillar: 'Automated vs. Manual Ingestion Ratio',
      kpi_name: 'Automated Discovery Ingestion Ratio (%)',
      current_value: ops02Val,
      raw_value: ops02Val,
      unit: '%',
      data_status: totalCis > 0 ? 'measured' : 'insufficient_data',
      target_crawl: '40% automated',
      target_walk: '70% automated',
      target_run: '88% automated',
      target_fly: '96%+ automated via Discovery / SGC',
      primary_tables: ['cmdb_ci', 'discovery_status'],
      key_columns_and_rels: ['discovery_source', 'last_discovered', 'discovery_status.state'],
      notes:
        `${cisWithAutomatedSource.length} of ${totalCis} CIs report a non-manual discovery_source. discovery_status runs synced: ${operationalData.discoveryStatuses.length}.`,
    },
    {
      kpi_id: 'OPS-03',
      governance_tier: 'Operational',
      persona: 'SIAM Data Steward',
      domain_pillar: 'IRE De-duplication & Reconciliation Conflict Backlog',
      kpi_name: 'Open IRE De-duplication Task Count',
      current_value: openDedupCount,
      raw_value: openDedupCount,
      unit: 'tasks',
      data_status:
        tableMap.has('reconcile_duplicate_task') || tableMap.has('cmdb_dup_task')
          ? 'measured'
          : 'insufficient_data',
      target_crawl: '< 50 open tasks',
      target_walk: '< 15 open tasks',
      target_run: '< 5 open tasks',
      target_fly: '0 open duplicate tasks',
      primary_tables: ['reconcile_duplicate_task', 'duplicate_audit_result', 'cmdb_reconciliation_definition'],
      key_columns_and_rels: ['state', 'cmdb_ci', 'duplicate_ci'],
      notes:
        `${openDedupCount} open tasks out of ${totalDedupCount} reconcile_duplicate_task records (${operationalData.liveAggregates?.duplicateAuditResultTotal ?? operationalData.duplicateAuditResults?.length ?? 0} duplicate_audit_result rows).`,
    },
    {
      kpi_id: 'OPS-04',
      governance_tier: 'Operational',
      persona: 'Technical CI / Server Owner',
      domain_pillar: 'Data Certification & Lifecycle Policy Adherence',
      kpi_name: 'Freshness <=90d & Active Data Policy Governance (%)',
      current_value: freshnessScore,
      raw_value: freshnessScore,
      unit: '%',
      data_status: totalCis > 0 ? 'partial' : 'insufficient_data',
      target_crawl: '60% <= 90d fresh',
      target_walk: '80% <= 90d + policies active',
      target_run: '92% <= 90d + attestation SLA',
      target_fly: '98% automated Data Manager lifecycle',
      primary_tables: ['cmdb_ci', 'cmdb_data_management_policy', 'cert_task'],
      key_columns_and_rels: ['sys_updated_on', 'cmdb_data_management_policy.active'],
      notes:
        `${totalCis - staleCis.length}/${totalCis} CIs updated within 90 days (${staleCis.length} stale). Active Data Manager policies: ${activePoliciesCount}/${dataPolicies.length}. cert_task=${tableMap.get('cert_task')?.recordCount ?? 0} rows.`,
    },
    {
      kpi_id: 'OPS-05',
      governance_tier: 'Operational',
      persona: 'Service Desk / AIOps Analyst',
      domain_pillar: 'AIOps Root-Cause CI Association Accuracy',
      kpi_name: 'ITOM Alert & Incident Valid CI Binding (%)',
      current_value: ops05Val,
      raw_value: ops05Val,
      unit: '%',
      data_status: alerts.length + incidents.length > 0 ? 'measured' : 'insufficient_data',
      target_crawl: '45% valid CI binding',
      target_walk: '70% valid CI binding',
      target_run: '88% valid CI binding',
      target_fly: '95%+ automated AIOps root-cause correlation',
      primary_tables: ['em_alert', 'incident', 'cmdb_ci'],
      key_columns_and_rels: ['em_alert.cmdb_ci', 'incident.cmdb_ci', 'metric_name'],
      notes:
        alerts.length + incidents.length === 0
          ? '0 em_alert and incident records synced in PDI.'
          : `${alertsBoundToSyncedCi.length}/${alerts.length} ITOM alerts and ${incidents.filter((i) => i.cmdbCiId && ciById.has(i.cmdbCiId)).length}/${incidents.length} incidents resolve to synced CIs.`,
    },
  ];

  // Apply transparent Exception-Adjusted scoring alongside Raw scores (never overwriting Raw)
  const enrichedKpis = rawKpis.map((kpi) => {
    const exemptedTables = findExemptionsForKpi(kpi.kpi_id, kpi.primary_tables);
    if (exemptedTables.length === 0) {
      return {
        ...kpi,
        exception_adjusted_value: kpi.raw_value ?? kpi.current_value,
      };
    }

    let adjustedVal: number | string | null = kpi.raw_value ?? kpi.current_value;
    let exceptionNote = `Exempted table(s) [${exemptedTables.join(', ')}] via Customer Exception.`;

    if (kpi.kpi_id === 'STR-03') {
      adjustedVal = critPct;
      exceptionNote = `SBOM table(s) [${exemptedTables.join(', ')}] exempted by Customer Exception; Exception-Adjusted score evaluates strictly on cmdb_ci criticality (${cisWithCriticality.length}/${totalCis}). Raw status remains insufficient_data.`;
    } else if (kpi.kpi_id === 'STR-02' && exemptedTables.some((t) => t === 'cmn_cost_center' || t === 'fm_expense_line')) {
      adjustedVal = str02OwnerOnlyVal;
      exceptionNote = `FinOps/Cost Center table [${exemptedTables.join(', ')}] exempted; Exception-Adjusted score measures owned_by coverage (${str02OwnerOnlyVal ?? 0}%).`;
    } else if (kpi.kpi_id === 'STR-01' && exemptedTables.includes('sn_gf_goal') && str01Val !== null) {
      adjustedVal = str01Val;
      exceptionNote = `SPM Goal table (sn_gf_goal) exempted via Customer Exception; Business App alignment (${str01Val}%) evaluated without Strategic Goal penalty.`;
    } else if (kpi.kpi_id === 'TAC-04' && tac04Val === null && swInstalls.length + licenses.length > 0) {
      adjustedVal = pct(samEntitledCount, licenses.length);
      exceptionNote = `HAM table(s) [${exemptedTables.join(', ')}] exempted; Exception-Adjusted score reflects SAM entitlement coverage.`;
    }

    return {
      ...kpi,
      exempted_tables: exemptedTables,
      exception_adjusted_value: adjustedVal,
      exception_note: exceptionNote,
    };
  });

  // Administrator & ALL receive the complete 15 KPI suite for cross-tier governance debriefing
  const filteredKpis =
    requestedTier === 'ALL' || requestedTier === 'Administrator'
      ? enrichedKpis
      : enrichedKpis.filter((k) => k.governance_tier === requestedTier);

  // Summarize top observed gaps deterministically
  const gapGrouped = new Map<
    string,
    {
      gap_type: string;
      source_table: string;
      count: number;
      severity: 'critical' | 'high' | 'medium' | 'low';
      sample_ci_names: string[];
    }
  >();

  for (const h of healthIssues) {
    if (h.status !== 'detected') continue;
    const key = `${h.issueType}::${h.sourceTable || h.ciClass}`;
    const existing = gapGrouped.get(key) || {
      gap_type: h.issueType,
      source_table: h.sourceTable || h.ciClass,
      count: 0,
      severity: h.severity,
      sample_ci_names: [],
    };
    existing.count += 1;
    if (h.ciName && existing.sample_ci_names.length < 5 && !existing.sample_ci_names.includes(h.ciName)) {
      existing.sample_ci_names.push(h.ciName);
    }
    gapGrouped.set(key, existing);
  }

  const observedGaps: DecisionIntelligenceGap[] = Array.from(gapGrouped.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 12)
    .map((g) => ({
      gap_type: g.gap_type,
      source_table: g.source_table,
      count: g.count,
      severity: g.severity,
      summary: `${g.count} active ${g.gap_type.replace(/_/g, ' ')} issue(s) detected in ${g.source_table}.`,
      sample_ci_names: g.sample_ci_names,
    }));

  const scenarioByCustomer = new Map<
    string,
    { customer_code: string; customer_name: string; industry: string; titles: string[] }
  >();
  for (const s of scenarios) {
    const existing = scenarioByCustomer.get(s.customerId) || {
      customer_code: s.customerId,
      customer_name: s.customerId,
      industry: s.industryDomain,
      titles: [],
    };
    existing.titles.push(`${s.scenarioCode}: ${s.title}`);
    scenarioByCustomer.set(s.customerId, existing);
  }
  const customerScenariosSummary = Array.from(scenarioByCustomer.values()).map((entry) => ({
    customer_code: entry.customer_code,
    customer_name: entry.customer_name,
    industry: entry.industry,
    scenario_count: entry.titles.length,
    scenario_titles: entry.titles.slice(0, 6),
  }));

  const migrationAnalysis = analyzeCsdm4To5Migration({
    cis,
    relationships,
    operationalData,
    pdiConfig,
    dedupTasks,
    healthIssues,
    tableExceptions,
  });

  const piDrift = migrationAnalysis.driftItems.find((d) => d.id === 'drift-b2-b3-pi20');

  return {
    instance_context: {
      instance_url: pdiConfig.instanceUrl,
      version: pdiConfig.version || 'Unknown',
      connected: pdiConfig.connected,
      last_sync_timestamp: pdiConfig.lastSyncTimestamp || new Date().toISOString(),
      target_csdm_stage: targetStage,
      csdm_framework: activeCsdmVersion,
      csdm_framework_confirmed: Boolean(pdiConfig.frameworkDetection?.confirmedVersion),
      total_cis_synced: totalCis,
      total_relationships_synced: relationships.length,
      knowledge_articles_count: knowledgeArticles.length,
      locations_count: locations.length,
      subscribers_count: subscribers.length,
      available_tables: availableTables,
      missing_or_empty_tables: missingOrEmptyTables,
      unavailable_or_restricted_tables: unavailableOrRestrictedTables,
      table_exceptions_count: approvedExceptions.length,
      exempted_tables: approvedExceptions.map((ex) => ({
        table_name: ex.tableName,
        reason_category: ex.reasonCategory,
        justification: ex.justification,
        affected_kpis: ex.affectedKpiIds,
      })),
      customer_scenarios_summary: customerScenariosSummary,
    },
    migration_and_drift_context: {
      release_family: migrationAnalysis.releaseFamily,
      pi_2_0_sync_cutoff_risk: migrationAnalysis.postXanaduLifecycleCutoff
        ? `HIGH (${migrationAnalysis.releaseFamily} is post-Xanadu: ongoing PI 2.0 bidirectional sync has stopped; ${piDrift?.liveObservation || ''})`
        : `${migrationAnalysis.releaseFamily}: verify PI 2.0 dependencies before enabling`,
      paper_vs_product_drift_flags: migrationAnalysis.driftItems
        .filter((d) => d.severity !== 'info')
        .map((d) => `${d.topicRef} ${d.area}: ${d.liveObservation}`),
      ownership_inference_candidates_count: migrationAnalysis.ownershipCandidates.length,
      multi_source_overlap_classes: migrationAnalysis.multiSourceOverlaps
        .filter((m) => m.sources.length > 1 || m.duplicateNameCollisions > 0)
        .slice(0, 8)
        .map((m) => ({
          ci_class: m.ciClass,
          sources: m.sources.map((s) => `${s.source} (${s.count})`),
          collision_count: m.duplicateNameCollisions,
        })),
      semantic_relabel_candidates_count: migrationAnalysis.semanticCandidates.length,
      use_case_itsm_touched_classes: migrationAnalysis.useCaseTelemetry
        .slice(0, 8)
        .map((u) => ({
          ci_class: u.ciClass,
          total_cis: u.totalCis,
          itsm_linked_records:
            u.incidentsTouching + u.changesTouching + u.problemsTouching + u.alertsTouching + u.kbRunbooksTouching,
        })),
    },
    kpis: filteredKpis,
    observed_gaps: observedGaps,
    requested_tier: requestedTier,
  };
}
