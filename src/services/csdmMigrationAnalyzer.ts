import {
  CiRelationship,
  ConfigurationItem,
  DeDuplicationTask,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm';
import { CustomerTableExceptionRecord } from '../types/enterprise';
import { detectBrazilReleaseProfile } from './brazilCapabilities';

export interface PaperVsProductDriftItem {
  id: string;
  topicRef: string;
  area: string;
  csdm4Label: string;
  csdm5PaperLabel: string;
  instanceReality: string;
  liveObservation: string;
  severity: 'critical' | 'warning' | 'info';
  guardrailAction: string;
}

export interface Csdm4To5GlossaryMapping {
  topicRef: string;
  csdm4Term: string;
  csdm5Term: string;
  tableName: string;
  liveRowCount: number | null;
  tableReachability: string;
  semanticNote: string;
}

export interface SemanticRelabelCandidate {
  ciId: string;
  ciName: string;
  currentClass: string;
  currentCategory: string;
  currentDomain: string;
  proposedCsdm5Type:
    | 'Technology Management Service'
    | 'Application Service (Retain for Event Impact)'
    | 'Service Instance (Review Only — No UI)'
    | 'Dynamic CI Group / Support Team'
    | 'Digital Product (Business Application Label)';
  confidence: 'High' | 'Medium' | 'Low';
  evidence: string[];
  guardrailNote: string;
}

export interface OwnershipInferenceCandidate {
  ciId: string;
  ciName: string;
  ciClass: string;
  currentOwner: string;
  currentSupportGroup: string;
  suggestedOwnerOrGroup: string;
  confidence: 'High' | 'Medium' | 'Low';
  evidenceSources: string[];
}

export interface MultiSourceOverlapRow {
  ciClass: string;
  totalCis: number;
  sources: { source: string; count: number }[];
  duplicateNameCollisions: number;
  staleCount: number;
  recommendedPrecedenceAction: string;
}

export interface UseCaseTelemetryRow {
  ciClass: string;
  totalCis: number;
  withOwnerAndGroup: number;
  incidentsTouching: number;
  changesTouching: number;
  problemsTouching: number;
  alertsTouching: number;
  kbRunbooksTouching: number;
  useCaseCoveragePct: number;
}

export interface CapabilityBacklogItem {
  id: string;
  category: 'Core CMDB (A1–A12)' | 'CSDM 4→5 Migration (B1–B11)' | 'Unresolvables (U1–U12)' | 'Custom AI & Multi-Client';
  topic: string;
  status: 'completed' | 'human_gate' | 'backlog';
  whereInApp: string;
  details: string;
  ownerOrBlocker: string;
}

export interface LifeCycleSimulationItem {
  ciId: string;
  ciName: string;
  ciClass: string;
  installStatus: string;
  operationalStatus: string;
  currentLifeCycleStage: string;
  currentLifeCycleStatus: string;
  proposedLifeCycleStage: string;
  proposedLifeCycleStatus: string;
  simulationState: 'already_mapped' | 'ready_to_map' | 'collision_risk' | 'unmapped';
  note: string;
}

export interface BaRationalizationCandidate {
  id: string;
  kind: 'similar_name_cluster' | 'ghost_unlinked_app';
  primaryAppId: string;
  primaryAppName: string;
  relatedAppIds: string[];
  relatedAppNames: string[];
  owner: string;
  evidence: string[];
}

export interface FoundationAuditSummary {
  totalCisInInstance: number;
  missingOwnerCount: number;
  inactiveOwnerCount: number;
  missingSupportGroupCount: number;
  missingManagedByGroupCount: number;
  emptySupportGroupsCount: number;
  emptySupportGroupNames: string[];
}

export interface BusinessProcessAuditSummary {
  processCisCount: number;
  m2mLinksCount: number;
  unlinkedProcesses: { id: string; name: string }[];
  cisWithLegacyFieldCount: number;
}

export interface CsdmMigrationAnalysisResult {
  evaluatedAt: string;
  releaseFamily: string;
  postXanaduLifecycleCutoff: boolean;
  driftItems: PaperVsProductDriftItem[];
  glossaryMappings: Csdm4To5GlossaryMapping[];
  semanticCandidates: SemanticRelabelCandidate[];
  ownershipCandidates: OwnershipInferenceCandidate[];
  multiSourceOverlaps: MultiSourceOverlapRow[];
  useCaseTelemetry: UseCaseTelemetryRow[];
  lifeCycleSimulation: {
    populatedCount: number;
    emptyCount: number;
    mappingRulesCount: number;
    collisionRiskCount: number;
    readyToMapCount: number;
    items: LifeCycleSimulationItem[];
  };
  baRationalizationCandidates: BaRationalizationCandidate[];
  manualSourceSummary: {
    totalCisInInstance: number;
    emptySourceCount: number;
    manualEntryCount: number;
    unknownSourceCount: number;
    automatedCount: number;
    distribution: { source: string; count: number }[];
  };
  foundationAudit: FoundationAuditSummary;
  businessProcessAudit: BusinessProcessAuditSummary;
  ireRulesSummary: {
    identifiersCount: number;
    identifierEntriesCount: number;
    reconciliationRulesCount: number;
    datasourcePrecedenceCount: number;
  };
  capabilityBacklogMatrix: CapabilityBacklogItem[];
}

export function analyzeCsdm4To5Migration(params: {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData: PdiOperationalData;
  pdiConfig: PdiConfig;
  dedupTasks: DeDuplicationTask[];
  healthIssues: HealthIssueItem[];
  tableExceptions?: CustomerTableExceptionRecord[];
}): CsdmMigrationAnalysisResult {
  const { cis, relationships, operationalData, pdiConfig, dedupTasks, tableExceptions = [] } = params;

  const tableMap = new Map(pdiConfig.ingestedTables.map((t) => [t.name.toLowerCase(), t]));
  const ciById = new Map(cis.map((c) => [c.id, c]));
  const brazilProfile = detectBrazilReleaseProfile(pdiConfig.version);
  const releaseFamily = brazilProfile.family === 'Unknown' ? (pdiConfig.version || 'Unknown (Scan PDI)') : brazilProfile.family;
  const postXanaduLifecycleCutoff = brazilProfile.postXanaduLifecycleCutoff;
  const isBrazilOrLater = brazilProfile.isBrazilOrLater;

  const relTypes = operationalData.relTypes || [];
  const agg = operationalData.liveAggregates;
  const hasConsumesRel =
    (agg?.consumesRelCount ?? 0) > 0 || relTypes.some((r) => r.name.toLowerCase().includes('consumes'));
  const hasUsesRel =
    (agg?.usesRelCount ?? 0) > 0 || relTypes.some((r) => r.name.toLowerCase().includes('uses::used by'));

  const lifeCycleStageTbl = tableMap.get('life_cycle_stage');
  const lifeCycleStatusTbl = tableMap.get('life_cycle_stage_status');
  const lifeCycleStageRows = lifeCycleStageTbl?.recordCount ?? null;
  const lifeCycleStatusRows = lifeCycleStatusTbl?.recordCount ?? null;
  const lifeCycleControlRows = tableMap.get('life_cycle_control')?.recordCount ?? 0;
  const lifeCycleMappingRows = tableMap.get('life_cycle_mapping')?.recordCount ?? 0;

  const bizAppRows = tableMap.get('cmdb_ci_business_app')?.recordCount ?? 0;
  const techSvcRows = tableMap.get('cmdb_ci_service_technical')?.recordCount ?? 0;
  const appSvcRows = tableMap.get('cmdb_ci_service_discovered')?.recordCount ?? 0;
  const dataSvcInstRows = tableMap.get('cmdb_ci_data_service_instance')?.recordCount ?? 0;
  const bizProcRows = tableMap.get('cmdb_ci_business_process')?.recordCount ?? 0;
  const bizProcM2mRows = agg?.businessProcessM2mCount ?? tableMap.get('cmdb_m2m_business_process_ci')?.recordCount ?? 0;
  const aiFuncRows = tableMap.get('cmdb_ci_function_ai')?.recordCount ?? 0;
  const aiApplRows = tableMap.get('cmdb_ci_appl_ai_application')?.recordCount ?? 0;
  const aiDmRows = tableMap.get('alm_ai_system_digital_asset')?.recordCount ?? 0;
  const sbomCoreRows = tableMap.get('sn_sbom_doc')?.recordCount ?? 0;

  // 1. Paper vs Product Drift Register (B1, B2, B3, B4, B6, B8, B10, U1-U3, U10) — release-aware through ServiceNow Brazil
  const driftItems: PaperVsProductDriftItem[] = [
    {
      id: 'drift-b1-rel',
      topicRef: 'B1 / U1',
      area: 'BA → Application Service / Service Instance Relationship',
      csdm4Label: 'Consumes::Consumed by',
      csdm5PaperLabel: 'Uses::Used by',
      instanceReality: isBrazilOrLater
        ? 'Brazil ships the CSDM Business Application to Infrastructure AI Specialist creating Uses::Used by, while legacy EA/SPM scripts may still query Consumes::Consumed by.'
        : 'Pre-Brazil EA/SPM still expects Consumes::Consumed by; Uses::Used by is not universally active in product scripts.',
      liveObservation: !pdiConfig.connected
        ? 'Connect & Scan PDI to inspect live cmdb_rel_type rows.'
        : `Live cmdb_rel_ci: Consumes*=${agg?.consumesRelCount ?? (hasConsumesRel ? '>=1' : 0)} edges vs Uses::Used by=${agg?.usesRelCount ?? (hasUsesRel ? '>=1' : 0)} edges (${relTypes.length} rel types).`,
      severity: hasConsumesRel ? 'warning' : 'info',
      guardrailAction: isBrazilOrLater
        ? 'Audit EA/SPM reports for Consumes::Consumed by before enabling Brazil Uses::Used by AI mapping.'
        : 'Target Consumes::Consumed by in product integrations today; avoid custom relationship types that will collide on upgrade.',
    },
    {
      id: 'drift-b4-service-instance',
      topicRef: 'B4 / U12',
      area: 'Application Service → Service Instance Parent',
      csdm4Label: 'Application Service (cmdb_ci_service_auto)',
      csdm5PaperLabel: 'Service Instance (new parent label)',
      instanceReality: isBrazilOrLater
        ? 'Brazil provides the Service Instance creation wizard under CSDM > Manage Technology Management Services > Service Instance; verify Event Impact coverage per subclass.'
        : 'Pre-Brazil instances have no dedicated Service Instance UI; new Service Instance sub-types are excluded from Event Impact Analysis.',
      liveObservation: `Synced Application Services (cmdb_ci_service_discovered=${appSvcRows} rows), Data Service Instance (cmdb_ci_data_service_instance=${dataSvcInstRows} rows), Technical Services (cmdb_ci_service_technical=${techSvcRows} rows).`,
      severity: dataSvcInstRows > 0 ? 'warning' : 'info',
      guardrailAction: isBrazilOrLater
        ? 'Use the Brazil Service Instance wizard for new topologies and verify Event Impact rules before retiring legacy cmdb_ci_service_discovered.'
        : 'Keep operational event-monitored services on cmdb_ci_service_discovered / cmdb_ci_service_auto; do not migrate operations onto new UI-less Service Instance types yet.',
    },
    {
      id: 'drift-b2-b3-pi20',
      topicRef: 'B2 / B3 / U2 / U3',
      area: 'Legacy Status → Life Cycle Stage/Status & PI 2.0',
      csdm4Label: 'install_status / operational_status',
      csdm5PaperLabel: 'life_cycle_stage + life_cycle_stage_status (Brazil Life Cycle Sync)',
      instanceReality: isBrazilOrLater
        ? 'Brazil provides structured Life Cycle migration & automated sync across Asset/CI/IBI tables; post-Xanadu PI 2.0 reverse sync remains irreversible.'
        : 'Ongoing sync stops after Xanadu; forward rule fires on any CI edit; disabling PI 2.0 risks irreversible data loss.',
      liveObservation: `Release: ${releaseFamily}${postXanaduLifecycleCutoff ? ' (Post-Xanadu PI 2.0 cutoff)' : ''}. life_cycle_stage=${lifeCycleStageRows ?? 'Not scanned'}, status=${lifeCycleStatusRows ?? 'Not scanned'}, mapping=${lifeCycleMappingRows}, control=${lifeCycleControlRows}. Live CIs w/ life_cycle_stage: ${agg ? `${agg.lifeCyclePopulatedCount.toLocaleString()} populated / ${agg.lifeCycleEmptyCount.toLocaleString()} empty` : 'pending scan'}.`,
      severity: postXanaduLifecycleCutoff ? 'critical' : 'warning',
      guardrailAction: 'Run Script/Flow dependency scan before touching Life Cycle migration or PI 2.0. Never overwrite legacy status fields without a class-level human sign-off.',
    },
    {
      id: 'drift-b6-digital-product',
      topicRef: 'B6',
      area: 'Business Application → Digital Product',
      csdm4Label: 'Business Application / Application Owner',
      csdm5PaperLabel: 'Digital Product / Digital Portfolio Owner',
      instanceReality: 'Tables are unchanged (cmdb_ci_business_app); semantic shift only toward product ownership.',
      liveObservation: `cmdb_ci_business_app=${bizAppRows} live rows. Rationalization & semantic classification evaluated below.`,
      severity: 'info',
      guardrailAction: 'Keep table API queries on cmdb_ci_business_app; update governance scorecards and glossary to reflect Digital Portfolio ownership.',
    },
    {
      id: 'drift-b8-biz-process',
      topicRef: 'B8',
      area: 'Business Process Legacy Reference Field',
      csdm4Label: 'business_process singular reference field',
      csdm5PaperLabel: 'Explicit process CI & M2M relationships',
      instanceReality: 'Singular business_process reference field is legacy in CSDM 5 and not recommended.',
      liveObservation: `cmdb_ci_business_process=${bizProcRows} rows, cmdb_m2m_business_process_ci=${bizProcM2mRows} links in live PDI.`,
      severity: bizProcRows > 0 && bizProcM2mRows === 0 ? 'warning' : 'info',
      guardrailAction: 'Scan scripts/flows/reports for business_process references and migrate ambiguous links to cmdb_m2m_business_process_ci / cmdb_rel_ci edges with owner review.',
    },
    {
      id: 'drift-b10-u10-ai',
      topicRef: 'B10 / U10',
      area: isBrazilOrLater ? 'AI Asset Governance (Brazil SICT & CMDB AI Agents)' : 'AI Asset Governance (Without AI Control Tower)',
      csdm4Label: 'Not modeled in CSDM 4',
      csdm5PaperLabel: 'AI Application / AI Function / Digital Asset / Super Intelligence Control Tower',
      instanceReality: isBrazilOrLater
        ? 'Brazil renames AI Control Tower to Super Intelligence Control Tower (SICT) with unified AI inventory, EU AI Act / NIST AI RMF scoring and AI Guardian guardrails; Service Graph Workspace is deprecated into CMDB Workspace.'
        : 'Prompts and datasets have product/digital asset models but no native CI classes without AI Control Tower.',
      liveObservation: `cmdb_ci_function_ai=${aiFuncRows} rows, alm_ai_system_digital_asset=${aiDmRows} rows (${tableMap.get('alm_ai_system_digital_asset')?.reachability || 'not scanned'}), cmdb_ci_appl_ai_application=${aiApplRows} rows, sn_sbom_doc=${sbomCoreRows} rows (${tableMap.get('sn_sbom_doc')?.reachability || 'not scanned'}).`,
      severity: aiFuncRows + aiDmRows > 0 ? 'info' : 'warning',
      guardrailAction: isBrazilOrLater
        ? 'Verify SICT activation and EU AI Act / NIST AI RMF ownership; use cmdb_ci_function_ai and cmdb_ci_appl_ai_application in CMDB Workspace.'
        : 'Use cmdb_ci_function_ai for consumed AI and cmdb_ci_appl_ai_application for self-hosted AI when AI Control Tower is not licensed.',
    },
  ];

  // 2. Grounded CSDM 4 <-> CSDM 5 Glossary Mapping (B11 / U12)
  const glossarySpecs: Omit<Csdm4To5GlossaryMapping, 'liveRowCount' | 'tableReachability'>[] = [
    {
      topicRef: 'B4 / U12',
      csdm4Term: 'Application Service',
      csdm5Term: 'Service Instance (Application Service is one sub-type)',
      tableName: 'cmdb_ci_service_discovered',
      semanticNote: isBrazilOrLater
        ? 'Brazil ships the Service Instance wizard (CSDM > Manage Technology Management Services > Service Instance); verify Event Impact rules per subclass.'
        : 'Table name unchanged; keep operational & Event Impact services here until Brazil Service Instance UI ships.',
    },
    {
      topicRef: 'B5',
      csdm4Term: 'Technical Service / Technical Service Offering',
      csdm5Term: 'Technology Management Service / Offering',
      tableName: 'cmdb_ci_service_technical',
      semanticNote: 'Label change on existing tables; audit old records that mistakenly hold Application Services or Support Groups.',
    },
    {
      topicRef: 'B6',
      csdm4Term: 'Business Application & Application Owner',
      csdm5Term: 'Digital Product & Digital Portfolio Owner',
      tableName: 'cmdb_ci_business_app',
      semanticNote: 'Labels move toward product ownership while underlying cmdb_ci_business_app table stays intact.',
    },
    {
      topicRef: 'B1 / U1',
      csdm4Term: 'Consumes::Consumed by (BA ↔ App Service)',
      csdm5Term: 'Uses::Used by (White Paper)',
      tableName: 'cmdb_rel_type',
      semanticNote: 'Product EA/SPM still expects Consumes::Consumed by; verify cmdb_rel_type on live instance before changing scripts.',
    },
    {
      topicRef: 'B9',
      csdm4Term: 'Design / Build / Manage Technical Service',
      csdm5Term: 'Ideation & Strategy + Design & Planning + Build & Integration + Service Delivery',
      tableName: 'sn_align_core_planning_item',
      semanticNote: 'Optional scope driven by licensed SPM/EA/SBOM/AI modules; log Table Exceptions for unlicensed tables.',
    },
    {
      topicRef: 'B2 / U2',
      csdm4Term: 'install_status & operational_status',
      csdm5Term: 'life_cycle_stage & life_cycle_stage_status',
      tableName: 'life_cycle_stage',
      semanticNote: isBrazilOrLater
        ? 'Brazil supports automated Life Cycle migration & sync across Asset/CI/IBI tables; verify scripts/reports before enabling PI 2.0.'
        : 'Round-trip sync is lossy and stops after Xanadu; verify dependencies before PI 2.0 activation.',
    },
    {
      topicRef: 'B10 / U10',
      csdm4Term: 'Unmodeled AI Services',
      csdm5Term: 'AI Function, AI Application & AI Digital Asset',
      tableName: 'cmdb_ci_function_ai',
      semanticNote: 'Prompts/datasets tracked via Digital Assets/Product Models rather than custom CI classes.',
    },
  ];

  const glossaryMappings: Csdm4To5GlossaryMapping[] = glossarySpecs.map((g) => {
    const tbl = tableMap.get(g.tableName.toLowerCase());
    return {
      ...g,
      liveRowCount: tbl ? tbl.recordCount : null,
      tableReachability: tbl ? (tbl.reachability || tbl.status) : 'not_scanned',
    };
  });

  // 3. Semantic CSDM 4 -> 5 Classifier (B4, B5, B6) — Evidence & Confidence, Human Review Gate
  const adjNeighbors = new Map<string, ConfigurationItem[]>();
  for (const r of relationships) {
    const s = ciById.get(r.sourceId);
    const t = ciById.get(r.targetId);
    if (s && t) {
      const sArr = adjNeighbors.get(s.id) || [];
      sArr.push(t);
      adjNeighbors.set(s.id, sArr);
      const tArr = adjNeighbors.get(t.id) || [];
      tArr.push(s);
      adjNeighbors.set(t.id, tArr);
    }
  }

  const semanticCandidates: SemanticRelabelCandidate[] = [];
  for (const ci of cis) {
    const cls = (ci.ciClass || '').toLowerCase();
    const neighbors = adjNeighbors.get(ci.id) || [];
    const nameLower = ci.name.toLowerCase();

    if (ci.category === 'technical_service' || cls === 'cmdb_ci_service_technical') {
      const hasInfraNeighbors = neighbors.some((n) => n.domain === 'operate');
      const hasBizAppNeighbor = neighbors.some((n) => n.category === 'business_application');
      const looksLikeTeam =
        nameLower.includes('team') ||
        nameLower.includes('desk') ||
        nameLower.includes('support') ||
        nameLower.includes('squad');

      let proposedType: SemanticRelabelCandidate['proposedCsdm5Type'] = 'Technology Management Service';
      let confidence: 'High' | 'Medium' | 'Low' = 'Medium';
      const evidence: string[] = [`Class=${ci.ciClass || 'cmdb_ci_service_technical'}`, `${neighbors.length} linked CIs`];

      if (looksLikeTeam && !hasInfraNeighbors) {
        proposedType = 'Dynamic CI Group / Support Team';
        confidence = 'Medium';
        evidence.push('Name suggests support organization with 0 direct infrastructure links');
      } else if (hasBizAppNeighbor && hasInfraNeighbors) {
        proposedType = 'Application Service (Retain for Event Impact)';
        confidence = 'High';
        evidence.push('Bridges Business Application and Operate infrastructure — behaves like an Application Service');
      } else {
        evidence.push('Infrastructure/platform capability aligned to Technology Management Service');
      }

      semanticCandidates.push({
        ciId: ci.id,
        ciName: ci.name,
        currentClass: ci.ciClass || 'cmdb_ci_service_technical',
        currentCategory: ci.category,
        currentDomain: ci.domain,
        proposedCsdm5Type: proposedType,
        confidence,
        evidence,
        guardrailNote: 'Human service design authority must approve boundary reclassification.',
      });
    } else if (ci.category === 'application_service' || cls === 'cmdb_ci_service_discovered' || cls === 'cmdb_ci_service_auto') {
      semanticCandidates.push({
        ciId: ci.id,
        ciName: ci.name,
        currentClass: ci.ciClass || 'cmdb_ci_service_discovered',
        currentCategory: ci.category,
        currentDomain: ci.domain,
        proposedCsdm5Type: 'Application Service (Retain for Event Impact)',
        confidence: 'High',
        evidence: [
          `Connected to ${neighbors.length} CIs`,
          'Operational event impact depends on cmdb_ci_service_auto / discovered',
        ],
        guardrailNote: 'Do NOT migrate to a new Service Instance sub-type while Event Impact Analysis & UI remain absent.',
      });
    } else if (ci.category === 'business_application' || cls === 'cmdb_ci_business_app') {
      semanticCandidates.push({
        ciId: ci.id,
        ciName: ci.name,
        currentClass: ci.ciClass || 'cmdb_ci_business_app',
        currentCategory: ci.category,
        currentDomain: ci.domain,
        proposedCsdm5Type: 'Digital Product (Business Application Label)',
        confidence: ci.owner ? 'High' : 'Medium',
        evidence: [
          `Owner=${ci.owner || 'Unassigned'}`,
          `CostCenter=${ci.costCenter || 'Unassigned'}`,
          `${neighbors.length} CSDM edges`,
        ],
        guardrailNote: 'Table cmdb_ci_business_app remains unchanged; align Digital Portfolio Owner role on confirm.',
      });
    }
  }

  // 4. "Who Touched It" Ownership Inference (A5, U4) — Strictly from live incidents, changes, assets & neighbors
  const ownershipCandidates: OwnershipInferenceCandidate[] = [];
  for (const ci of cis) {
    const missingOwner = !ci.owner || ci.owner === 'Unassigned';
    const missingGroup = !ci.supportGroup || ci.supportGroup === 'Unassigned';
    if (!missingOwner && !missingGroup) continue;

    const evidenceMap = new Map<string, { score: number; reasons: string[] }>();
    const addVote = (candidate: string | undefined, weight: number, reason: string) => {
      const clean = (candidate || '').trim();
      if (!clean || clean === 'Unassigned') return;
      const existing = evidenceMap.get(clean) || { score: 0, reasons: [] };
      existing.score += weight;
      if (existing.reasons.length < 4) existing.reasons.push(reason);
      evidenceMap.set(clean, existing);
    };

    for (const inc of operationalData.incidents) {
      if (inc.cmdbCiId === ci.id && inc.assignmentGroup) {
        addVote(inc.assignmentGroup, 3, `Incident ${inc.number} assignment_group`);
      }
    }
    for (const chg of operationalData.changes) {
      if (chg.cmdbCiId === ci.id && chg.assignmentGroup) {
        addVote(chg.assignmentGroup, 3, `Change ${chg.number} assignment_group`);
      }
    }
    for (const ast of operationalData.assets) {
      if (ast.ciId === ci.id && ast.assignedTo) {
        addVote(ast.assignedTo, 2, `Asset ${ast.assetTag} assigned_to`);
      }
    }
    const neighbors = adjNeighbors.get(ci.id) || [];
    for (const n of neighbors) {
      if (n.owner && n.owner !== 'Unassigned') {
        addVote(n.owner, 1, `Connected CI "${n.name}" owner`);
      }
      if (n.supportGroup && n.supportGroup !== 'Unassigned') {
        addVote(n.supportGroup, 1, `Connected CI "${n.name}" support_group`);
      }
    }

    const ranked = Array.from(evidenceMap.entries()).sort((a, b) => b[1].score - a[1].score);
    const top = ranked[0];
    ownershipCandidates.push({
      ciId: ci.id,
      ciName: ci.name,
      ciClass: ci.ciClass || ci.category,
      currentOwner: ci.owner || 'Unassigned',
      currentSupportGroup: ci.supportGroup || 'Unassigned',
      suggestedOwnerOrGroup: top ? top[0] : 'No live ticket/asset/neighbor owner evidence',
      confidence: !top ? 'Low' : top[1].score >= 3 ? 'High' : 'Medium',
      evidenceSources: top
        ? top[1].reasons
        : ['No incident, change, HAM asset, or connected CI owner references found in current PDI pull.'],
    });
  }

  // 5. Multi-Source Overlap, Precedence & Retire-by-Consensus Ledger (A4, A7, U6)
  const classSourceMap = new Map<
    string,
    { total: number; sources: Map<string, number>; nameCounts: Map<string, Set<string>>; staleCount: number }
  >();
  for (const ci of cis) {
    const cls = ci.ciClass || ci.category;
    const src = ci.discoverySource || 'Unrecorded';
    const entry = classSourceMap.get(cls) || {
      total: 0,
      sources: new Map<string, number>(),
      nameCounts: new Map<string, Set<string>>(),
      staleCount: 0,
    };
    entry.total += 1;
    entry.sources.set(src, (entry.sources.get(src) || 0) + 1);
    const key = ci.name.trim().toLowerCase();
    const srcSet = entry.nameCounts.get(key) || new Set<string>();
    srcSet.add(src);
    entry.nameCounts.set(key, srcSet);
    if ((ci.lastDiscoveredDaysAgo ?? 0) > 90) entry.staleCount += 1;
    classSourceMap.set(cls, entry);
  }

  const multiSourceOverlaps: MultiSourceOverlapRow[] = Array.from(classSourceMap.entries())
    .map(([ciClass, data]) => {
      const sources = Array.from(data.sources.entries())
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count);
      let duplicateNameCollisions = 0;
      for (const sSet of data.nameCounts.values()) {
        if (sSet.size > 1) duplicateNameCollisions += 1;
      }
      const hasManual = sources.some((s) => s.source.toLowerCase().includes('manual') || s.source === 'Unrecorded');
      let recommendedPrecedenceAction = 'Single automated source observed; enforce Data Refresh Rule window.';
      if (sources.length > 1 && duplicateNameCollisions > 0) {
        recommendedPrecedenceAction =
          'Multi-source name collision detected: define attribute-level Reconciliation Precedence + Data Refresh Rule to stop discovery_source flip-flop.';
      } else if (sources.length > 1) {
        recommendedPrecedenceAction =
          'Multiple discovery sources populate this class: configure Data Refresh Rules so higher-priority feeds do not silently stall.';
      } else if (hasManual) {
        recommendedPrecedenceAction =
          'Manual / unrecorded discovery source in class: enforce IRE API ingestion & mandatory attestation.';
      }
      return {
        ciClass,
        totalCis: data.total,
        sources,
        duplicateNameCollisions,
        staleCount: data.staleCount,
        recommendedPrecedenceAction,
      };
    })
    .sort((a, b) => b.sources.length - a.sources.length || b.totalCis - a.totalCis);

  // 6. Use-Case Telemetry Alignment (A12, U11) — Which classes ITSM/ITOM/Knowledge actually touch
  const useCaseMap = new Map<
    string,
    {
      totalCis: number;
      withOwnerAndGroup: number;
      ciIdsWithOperationalTouch: Set<string>;
      incidents: number;
      changes: number;
      problems: number;
      alerts: number;
      kbs: number;
    }
  >();

  for (const ci of cis) {
    const cls = ci.ciClass || ci.category;
    const entry = useCaseMap.get(cls) || {
      totalCis: 0,
      withOwnerAndGroup: 0,
      ciIdsWithOperationalTouch: new Set<string>(),
      incidents: 0,
      changes: 0,
      problems: 0,
      alerts: 0,
      kbs: 0,
    };
    entry.totalCis += 1;
    if (ci.owner && ci.owner !== 'Unassigned' && ci.supportGroup && ci.supportGroup !== 'Unassigned') {
      entry.withOwnerAndGroup += 1;
    }
    useCaseMap.set(cls, entry);
  }

  const recordTouch = (
    ciId: string | undefined,
    field: 'incidents' | 'changes' | 'problems' | 'alerts' | 'kbs',
  ) => {
    if (!ciId) return;
    const ci = ciById.get(ciId);
    if (!ci) return;
    const entry = useCaseMap.get(ci.ciClass || ci.category);
    if (!entry) return;
    entry[field] += 1;
    entry.ciIdsWithOperationalTouch.add(ciId);
  };

  operationalData.incidents.forEach((i) => recordTouch(i.cmdbCiId, 'incidents'));
  operationalData.changes.forEach((c) => recordTouch(c.cmdbCiId, 'changes'));
  operationalData.problems.forEach((p) => recordTouch(p.cmdbCiId, 'problems'));
  operationalData.alerts.forEach((a) => recordTouch(a.cmdbCiId, 'alerts'));
  (operationalData.knowledgeArticles || []).forEach((k) => recordTouch(k.cmdbCiId, 'kbs'));

  const useCaseTelemetry: UseCaseTelemetryRow[] = Array.from(useCaseMap.entries())
    .map(([ciClass, d]) => ({
      ciClass,
      totalCis: d.totalCis,
      withOwnerAndGroup: d.withOwnerAndGroup,
      incidentsTouching: d.incidents,
      changesTouching: d.changes,
      problemsTouching: d.problems,
      alertsTouching: d.alerts,
      kbRunbooksTouching: d.kbs,
      useCaseCoveragePct: d.totalCis > 0 ? Math.round((d.ciIdsWithOperationalTouch.size / d.totalCis) * 1000) / 10 : 0,
    }))
    .sort((a, b) => (b.incidentsTouching + b.changesTouching + b.alertsTouching) - (a.incidentsTouching + a.changesTouching + a.alertsTouching) || b.totalCis - a.totalCis);

  // 6b. B2 Life Cycle Stage/Status Simulation (strictly against live life_cycle_mapping rules)
  const lcMappings = (operationalData.lifeCycleMappings || []).filter((m) => m.active);
  const lcSimItems: LifeCycleSimulationItem[] = [];
  let lcCollisionRiskCount = 0;
  let lcReadyToMapCount = 0;

  for (const ci of cis.slice(0, 250)) {
    const instStat = ci.installStatus || '';
    const opStat = String(ci.attributes?.operationalStatus || '');
    const curStage = ci.lifeCycleStage || '';
    const curStatus = ci.lifeCycleStageStatus || '';

    const matchedRule =
      lcMappings.find(
        (m) =>
          (m.table === (ci.ciClass || '') || m.table === 'cmdb_ci' || m.table === 'cmdb_ci_hardware') &&
          ((m.legacyField.includes('operational') && opStat && m.legacyValue.toLowerCase() === opStat.toLowerCase()) ||
            (m.legacyField.includes('install') && instStat && m.legacyValue.toLowerCase() === instStat.toLowerCase())),
      ) ||
      lcMappings.find(
        (m) =>
          m.table === 'cmdb_ci' &&
          m.legacyValue &&
          (m.legacyValue.toLowerCase() === opStat.toLowerCase() || m.legacyValue.toLowerCase() === instStat.toLowerCase()),
      );

    if (curStage && postXanaduLifecycleCutoff && (opStat || instStat)) {
      lcCollisionRiskCount += 1;
      lcSimItems.push({
        ciId: ci.id,
        ciName: ci.name,
        ciClass: ci.ciClass || ci.category,
        installStatus: instStat || '—',
        operationalStatus: opStat || '—',
        currentLifeCycleStage: curStage,
        currentLifeCycleStatus: curStatus || '—',
        proposedLifeCycleStage: matchedRule?.lifeCycleStage || curStage,
        proposedLifeCycleStatus: matchedRule?.lifeCycleStageStatus || curStatus || '—',
        simulationState: 'collision_risk',
        note: `Both legacy status and Life Cycle Stage populated on post-Xanadu (${releaseFamily}) instance — legacy/lifecycle sync is halted.`,
      });
    } else if (curStage) {
      lcSimItems.push({
        ciId: ci.id,
        ciName: ci.name,
        ciClass: ci.ciClass || ci.category,
        installStatus: instStat || '—',
        operationalStatus: opStat || '—',
        currentLifeCycleStage: curStage,
        currentLifeCycleStatus: curStatus || '—',
        proposedLifeCycleStage: curStage,
        proposedLifeCycleStatus: curStatus || '—',
        simulationState: 'already_mapped',
        note: 'Life Cycle Stage already populated on ServiceNow CI.',
      });
    } else if (matchedRule) {
      lcReadyToMapCount += 1;
      lcSimItems.push({
        ciId: ci.id,
        ciName: ci.name,
        ciClass: ci.ciClass || ci.category,
        installStatus: instStat || '—',
        operationalStatus: opStat || '—',
        currentLifeCycleStage: '—',
        currentLifeCycleStatus: '—',
        proposedLifeCycleStage: matchedRule.lifeCycleStage || '—',
        proposedLifeCycleStatus: matchedRule.lifeCycleStageStatus || '—',
        simulationState: 'ready_to_map',
        note: `Matched live life_cycle_mapping (${matchedRule.table}: ${matchedRule.legacyField}=${matchedRule.legacyValue}).`,
      });
    } else {
      lcSimItems.push({
        ciId: ci.id,
        ciName: ci.name,
        ciClass: ci.ciClass || ci.category,
        installStatus: instStat || '—',
        operationalStatus: opStat || '—',
        currentLifeCycleStage: '—',
        currentLifeCycleStatus: '—',
        proposedLifeCycleStage: 'Manual Review Required',
        proposedLifeCycleStatus: '—',
        simulationState: 'unmapped',
        note: 'No matching life_cycle_mapping rule for current legacy status; human class review required.',
      });
    }
  }

  // 6c. A9 Business Application Rationalization (Token similarity + ghost apps on live cmdb_ci_business_app)
  const bizApps = cis.filter((c) => c.category === 'business_application' || c.ciClass === 'cmdb_ci_business_app');
  const normalizeTokens = (name: string) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !['app', 'application', 'system', 'service', 'prod', 'production', 'dev'].includes(w));

  const baRationalizationCandidates: BaRationalizationCandidate[] = [];
  const clusteredIds = new Set<string>();
  for (let i = 0; i < bizApps.length; i++) {
    const a = bizApps[i];
    const tokensA = new Set(normalizeTokens(a.name));
    if (tokensA.size > 0 && !clusteredIds.has(a.id)) {
      const similarApps: ConfigurationItem[] = [];
      for (let j = i + 1; j < bizApps.length; j++) {
        const b = bizApps[j];
        const tokensB = normalizeTokens(b.name);
        const overlap = tokensB.filter((t) => tokensA.has(t));
        const jaccard = overlap.length / Math.max(1, new Set([...tokensA, ...tokensB]).size);
        if (overlap.length >= 2 || jaccard >= 0.5) {
          similarApps.push(b);
          clusteredIds.add(b.id);
        }
      }
      if (similarApps.length > 0) {
        clusteredIds.add(a.id);
        baRationalizationCandidates.push({
          id: `ba-cluster-${a.id}`,
          kind: 'similar_name_cluster',
          primaryAppId: a.id,
          primaryAppName: a.name,
          relatedAppIds: similarApps.map((s) => s.id),
          relatedAppNames: similarApps.map((s) => s.name),
          owner: a.owner || 'Unassigned',
          evidence: [
            `Name token similarity across ${similarApps.length + 1} cmdb_ci_business_app records`,
            `Owners: ${[a.owner || 'Unassigned', ...similarApps.map((s) => s.owner || 'Unassigned')].join(', ')}`,
          ],
        });
      }
    }

    const neighbors = adjNeighbors.get(a.id) || [];
    if (neighbors.length === 0 && (!a.owner || !a.supportGroup)) {
      baRationalizationCandidates.push({
        id: `ba-ghost-${a.id}`,
        kind: 'ghost_unlinked_app',
        primaryAppId: a.id,
        primaryAppName: a.name,
        relatedAppIds: [],
        relatedAppNames: [],
        owner: a.owner || 'Unassigned',
        evidence: [
          '0 cmdb_rel_ci edges to Application Services or Capabilities',
          `Missing ${!a.owner ? 'owned_by' : 'support_group'}`,
        ],
      });
    }
  }

  // 6d. A8 Manual & Empty Discovery Source Summary (exact live instance aggregates when connected)
  const dist = agg?.discoverySourceCounts || [];
  const totalCisInInstance = agg?.totalCisInInstance ?? cis.length;
  const emptySourceCount =
    dist.find((d) => d.source === '(empty)')?.count ??
    cis.filter((c) => !c.discoverySource).length;
  const manualEntryCount =
    dist.filter((d) => d.source.toLowerCase().includes('manual')).reduce((a, b) => a + b.count, 0) ||
    cis.filter((c) => (c.discoverySource || '').toLowerCase().includes('manual')).length;
  const unknownSourceCount =
    dist.filter((d) => d.source.toLowerCase() === 'unknown').reduce((a, b) => a + b.count, 0) ||
    cis.filter((c) => (c.discoverySource || '').toLowerCase() === 'unknown').length;
  const automatedCount = Math.max(0, totalCisInInstance - emptySourceCount - manualEntryCount - unknownSourceCount);

  // 6e. A10 Foundation Referential Audit
  const foundationAudit: FoundationAuditSummary = {
    totalCisInInstance,
    missingOwnerCount: agg?.missingOwnerCount ?? cis.filter((c) => !c.owner).length,
    inactiveOwnerCount: agg?.inactiveOwnerCount ?? 0,
    missingSupportGroupCount: agg?.missingSupportGroupCount ?? cis.filter((c) => !c.supportGroup).length,
    missingManagedByGroupCount: agg?.missingManagedByGroupCount ?? cis.filter((c) => !c.managedByGroup).length,
    emptySupportGroupsCount: agg?.emptySupportGroupsCount ?? 0,
    emptySupportGroupNames: agg?.emptySupportGroupNames ?? [],
  };

  // 6f. B8 Business Process Audit
  const processCis = cis.filter((c) => c.ciClass === 'cmdb_ci_business_process');
  const unlinkedProcesses = processCis
    .filter((p) => (adjNeighbors.get(p.id) || []).length === 0)
    .map((p) => ({ id: p.id, name: p.name }));
  const cisWithLegacyFieldCount = cis.filter((c) => Boolean(c.businessProcess)).length;

  const ireRulesSummary = {
    identifiersCount: tableMap.get('cmdb_identifier')?.recordCount ?? (operationalData.ireIdentifiers?.length || 0),
    identifierEntriesCount:
      tableMap.get('cmdb_identifier_entry')?.recordCount ??
      (operationalData.ireIdentifiers?.reduce((acc, i) => acc + i.entries.length, 0) || 0),
    reconciliationRulesCount:
      tableMap.get('cmdb_reconciliation_definition')?.recordCount ??
      (operationalData.reconciliationRules?.length || 0),
    datasourcePrecedenceCount: tableMap.get('cmdb_datasource_precedence')?.recordCount ?? 0,
  };

  // 7. Honest Completed vs Backlog Matrix covering A1-A12, B1-B11, U1-U12 and Multi-Client architecture
  const approvedExCount = tableExceptions.filter((e) => e.status === 'approved').length;
  const openDedup = agg?.reconcileDuplicateTaskOpen ?? dedupTasks.filter((t) => t.state === 'open').length;
  const totalDedup = agg?.reconcileDuplicateTaskTotal ?? dedupTasks.length;

  const capabilityBacklogMatrix: CapabilityBacklogItem[] = [
    {
      id: 'cap-a1',
      category: 'Core CMDB (A1–A12)',
      topic: 'A1 · CI Identity & De-duplication Queue',
      status: 'human_gate',
      whereInApp: 'IRE & Governance Hub → De-duplication Tasks',
      details: `Live reconcile_duplicate_task queue (${openDedup} open / ${totalDedup} total) linked to duplicate_audit_result candidates; never auto-merges.`,
      ownerOrBlocker: 'CMDB Steward elects survivor in workbench and executes merge inside ServiceNow Duplicate CI Remediator.',
    },
    {
      id: 'cap-a2',
      category: 'Core CMDB (A1–A12)',
      topic: 'A2 · Live Shadow IRE Payload Evaluator & Rule Inspector',
      status: 'completed',
      whereInApp: 'IRE & Governance Hub → IRE Identifier Coverage',
      details: `Reads live cmdb_identifier (${ireRulesSummary.identifiersCount}) & cmdb_identifier_entry (${ireRulesSummary.identifierEntriesCount}) rules and approximates identifier matching against live PDI CIs via REST. It does not call the ServiceNow IRE engine, so lookup rules, priorities and reconciliation are not simulated.`,
      ownerOrBlocker: 'Automated SGC import-set payload replay on external middleware feeds requires client SGC credentials.',
    },
    {
      id: 'cap-a3',
      category: 'Core CMDB (A1–A12)',
      topic: 'A3 · Class Accuracy & Reclassification Risk',
      status: 'human_gate',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Semantic Classifier)',
      details: 'Flags Technical vs Application Service misclassifications with cited neighbor evidence before edits.',
      ownerOrBlocker: 'ServiceNow class downgrade payload automation (preventing attribute loss) is platform-governed.',
    },
    {
      id: 'cap-a4',
      category: 'Core CMDB (A1–A12)',
      topic: 'A4 / U6 · Multi-Source Overlap, Precedence & Refresh Ledger',
      status: 'completed',
      whereInApp: 'IRE & Governance Hub → Discovery Sources & Brutal Readiness',
      details: `Audits live cmdb_reconciliation_definition (${ireRulesSummary.reconciliationRulesCount}), cmdb_datasource_precedence (${ireRulesSummary.datasourcePrecedenceCount}) and instance-wide discovery_source collisions.`,
      ownerOrBlocker: 'Authoring new reconciliation write rules in ServiceNow requires Change/Admin approval.',
    },
    {
      id: 'cap-a5',
      category: 'Core CMDB (A1–A12)',
      topic: 'A5 / U4 · "Who Touched It" Ownership Inference',
      status: 'human_gate',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Ownership Queue)',
      details: `Proposes ranked candidate owners for ${ownershipCandidates.length} unowned synced CIs (${foundationAudit.missingOwnerCount.toLocaleString()} missing owned_by instance-wide) with persisted steward review.`,
      ownerOrBlocker: 'Human decision authority required — AI never assigns owners autonomously.',
    },
    {
      id: 'cap-a6',
      category: 'Core CMDB (A1–A12)',
      topic: 'A6 / U9 · Relationships, Service Maps & Blast Radius',
      status: 'completed',
      whereInApp: 'Topology Visualizer & Blast Radius Modal',
      details: 'Dual-canvas CSDM topology, upstream/downstream blast radius, affected users and locations from live cmdb_rel_ci.',
      ownerOrBlocker: 'External observability traffic log ingestion (Dynatrace/OTel) is a future connector backlog item.',
    },
    {
      id: 'cap-a7',
      category: 'Core CMDB (A1–A12)',
      topic: 'A7 · Staleness (>90d) & Orphan Detection',
      status: 'completed',
      whereInApp: 'IRE & Governance Hub → Health & Actionables',
      details: 'Detects stale >90d CIs, orphan CIs and Data Manager policies/tasks without blind auto-retirement.',
      ownerOrBlocker: 'Multi-source retire-by-consensus execution inside ServiceNow Data Manager.',
    },
    {
      id: 'cap-a8',
      category: 'Core CMDB (A1–A12)',
      topic: 'A8 · Manual & Unrecorded Discovery Source Audit',
      status: 'completed',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Source Overlap)',
      details: `Tracks live instance-wide discovery_source gaps: ${emptySourceCount.toLocaleString()} empty, ${manualEntryCount.toLocaleString()} Manual Entry, ${unknownSourceCount.toLocaleString()} Unknown out of ${totalCisInInstance.toLocaleString()} CIs.`,
      ownerOrBlocker: 'Locking down manual CI creation ACLs / enforcing IRE API ingestion inside client ServiceNow.',
    },
    {
      id: 'cap-a9',
      category: 'Core CMDB (A1–A12)',
      topic: 'A9 · Business Application Rationalization',
      status: 'human_gate',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (BA Rationalization)',
      details: `Evaluates ${bizApps.length} Business Applications for similar-name clusters & ghost unlinked apps (${baRationalizationCandidates.length} candidates).`,
      ownerOrBlocker: 'EA portfolio owner review & external EA tool (LeanIX/Ardoq) master authority decision (U7).',
    },
    {
      id: 'cap-a10',
      category: 'Core CMDB (A1–A12)',
      topic: 'A10 · Foundation Referential Data, Inactive Owners & Empty Groups',
      status: 'completed',
      whereInApp: 'CSDM Hierarchy Matrix & Foundation Audit',
      details: `Live instance audit: ${foundationAudit.inactiveOwnerCount} CIs w/ inactive owners, ${foundationAudit.emptySupportGroupsCount} active support groups w/ 0 members, ${foundationAudit.missingManagedByGroupCount.toLocaleString()} missing managed_by_group.`,
      ownerOrBlocker: 'HR Workday/Entra leaver auto-reassignment flow in ServiceNow Flow Designer.',
    },
    {
      id: 'cap-a11',
      category: 'Core CMDB (A1–A12)',
      topic: 'A11 / U11 · Brutal AI Debriefing & Watermelon Detection',
      status: 'completed',
      whereInApp: 'Architecture Review (AI) & Admin Brutal AI Debrief',
      details: 'Exposes surface-vs-reality divergence and pairs Completeness with real ITSM/Change CI touch metrics.',
      ownerOrBlocker: 'Live scheduled truth-sampling against external cloud billing APIs.',
    },
    {
      id: 'cap-a12',
      category: 'Core CMDB (A1–A12)',
      topic: 'A12 · Use-Case Telemetry Alignment',
      status: 'completed',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Use-Case Telemetry)',
      details: 'Shows exact count of Incidents, Changes, Problems, Alerts and KBs resolving to each CI class.',
      ownerOrBlocker: 'Executive agreement on target business use cases (organizational charter).',
    },
    {
      id: 'cap-b1',
      category: 'CSDM 4→5 Migration (B1–B11)',
      topic: 'B1 / U1 · Paper vs. Product Drift Register',
      status: 'completed',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Drift Matrix)',
      details: 'Compares CSDM 5 white paper labels/relationships (Uses vs Consumes) against live scanned instance schema & release.',
      ownerOrBlocker: 'ServiceNow product roadmap updates to ship white-paper relationship scripts.',
    },
    {
      id: 'cap-b2-b3',
      category: 'CSDM 4→5 Migration (B1–B11)',
      topic: 'B2 / B3 / U2 / U3 · Life Cycle Translator, Sync Simulator & PI 2.0 Guardrail',
      status: 'human_gate',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Life Cycle & Dependency Scan)',
      details: `Release-aware (${releaseFamily}) simulator using ${lifeCycleMappingRows} live life_cycle_mapping rules (${lcReadyToMapCount} ready to map, ${lcCollisionRiskCount} collision risks in sample; ${agg?.lifeCyclePopulatedCount ?? 0} populated instance-wide).`,
      ownerOrBlocker: 'Sub-prod PI 2.0 activation testing & class-level human sign-off.',
    },
    {
      id: 'cap-b4-b5-b6',
      category: 'CSDM 4→5 Migration (B1–B11)',
      topic: 'B4 / B5 / B6 · Semantic Relabeling Classifier',
      status: 'human_gate',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Semantic Classifier)',
      details: `Evaluates ${semanticCandidates.length} service/app CIs into CSDM 5 roles with persisted review decisions while blocking unsafe Event Impact shifts.`,
      ownerOrBlocker: 'ServiceNow UI for Service Instance creation & Event Impact Analysis support.',
    },
    {
      id: 'cap-b7',
      category: 'CSDM 4→5 Migration (B1–B11)',
      topic: 'B7 · Hardcoded Script, Flow, Client Script & Transform Map Scanner',
      status: 'completed',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Dependency Scan)',
      details: 'Read-only ServiceNow probe over sys_script, sys_script_include, sys_script_client, sys_ui_policy, sys_hub_flow, sys_transform_map and sys_report.',
      ownerOrBlocker: 'Requires ServiceNow read ACLs on system tables (handles 403 honestly without fabricating).',
    },
    {
      id: 'cap-b8',
      category: 'CSDM 4→5 Migration (B1–B11)',
      topic: 'B8 · Business Process Legacy Field & M2M Audit',
      status: 'completed',
      whereInApp: 'IRE & Governance Hub → CSDM 4→5 Brutal Readiness (Drift & Process Audit)',
      details: `Audits ${bizProcRows} cmdb_ci_business_process records, ${bizProcM2mRows} cmdb_m2m_business_process_ci links and ${cisWithLegacyFieldCount} legacy field references.`,
      ownerOrBlocker: 'Process owner sign-off to convert legacy single-reference links to M2M / cmdb_rel_ci edges.',
    },
    {
      id: 'cap-b9',
      category: 'CSDM 4→5 Migration (B1–B11)',
      topic: 'B9 · Optional Scope & Customer Table Exceptions',
      status: 'completed',
      whereInApp: 'PDI Table Matrix & Table Reachability & Exceptions',
      details: `Maintains Customer Table Exceptions (${approvedExCount} approved) with dual Raw vs Exception-Adjusted KPIs.`,
      ownerOrBlocker: 'Customer commercial licensing sign-off for optional SPM/SBOM/AI Control Tower plugins.',
    },
    {
      id: 'cap-b10',
      category: 'CSDM 4→5 Migration (B1–B11)',
      topic: 'B10 / U10 · AI Asset Modeling (cmdb_ci_function_ai & Digital Assets)',
      status: 'completed',
      whereInApp: 'ServiceNow PDI Schema Audit & Drift Register',
      details: `Audits cmdb_ci_function_ai (${aiFuncRows}), cmdb_ci_appl_ai_application (${aiApplRows}) and alm_ai_system_digital_asset (${aiDmRows} / ${tableMap.get('alm_ai_system_digital_asset')?.reachability || 'unscanned'}) honestly.`,
      ownerOrBlocker: 'Native Prompt/Dataset CI classes await ServiceNow AI Control Tower / CSDM updates.',
    },
    {
      id: 'cap-b11',
      category: 'CSDM 4→5 Migration (B1–B11)',
      topic: 'B11 / U12 · Dual CSDM 4↔5 Grounded Glossary',
      status: 'completed',
      whereInApp: 'Library → Glossary & CSDM 4→5 Brutal Readiness',
      details: 'Side-by-side mapping of CSDM 4 vs CSDM 5 terms anchored to underlying table names & live PDI row counts.',
      ownerOrBlocker: 'Organization-wide change management & role training.',
    },
    {
      id: 'cap-u8',
      category: 'Unresolvables (U1–U12)',
      topic: 'U8 · Ephemeral Cloud & Container Churn Containment',
      status: 'backlog',
      whereInApp: 'ServiceNow Scan Catalog (cmdb_ci_kubernetes_cluster / cmdb_ci_docker_container)',
      details: 'Kubernetes clusters & containers are discoverable in catalog; automated pod-churn aggregation into stable service layers is pending.',
      ownerOrBlocker: 'Cloud Discovery / SGC policy to model deployments/clusters rather than ephemeral pods.',
    },
    {
      id: 'cap-mc-store',
      category: 'Custom AI & Multi-Client',
      topic: 'Certified ServiceNow Store Scoped App + Store Recertification',
      status: 'backlog',
      whereInApp: 'External Delivery Architecture',
      details: 'In-instance scoped app running profiling/IRE write-back so raw CIs never leave regulated client instances.',
      ownerOrBlocker: 'ServiceNow Store certification review, table ACL hardening and Partner Program review.',
    },
    {
      id: 'cap-mc-ea',
      category: 'Custom AI & Multi-Client',
      topic: 'U7 · EA Tool (LeanIX / Ardoq) vs. CMDB Master Authority',
      status: 'backlog',
      whereInApp: 'Enterprise Architecture Governance',
      details: 'Cannot be resolved by code alone; requires declaring one authoritative master + one-way sync.',
      ownerOrBlocker: 'Enterprise Architecture & Configuration Management charter decision.',
    },
    {
      id: 'cap-mc-cloud',
      category: 'Custom AI & Multi-Client',
      topic: 'Regional Tenant Cells, CMK Vault & Zero-Copy Warehouse Connectors',
      status: 'backlog',
      whereInApp: 'Admin → Azure & PostgreSQL Migration Export',
      details: 'Azure PostgreSQL 16 schema + migration SQL exported; live DATABASE_URL runtime, CMK cells & Zero-Copy pending.',
      ownerOrBlocker: 'Live PostgreSQL 16 server, SOC 2 / ISO 27001 audit & cloud cell provisioning.',
    },
  ];

  return {
    evaluatedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    releaseFamily,
    postXanaduLifecycleCutoff,
    driftItems,
    glossaryMappings,
    semanticCandidates,
    ownershipCandidates,
    multiSourceOverlaps,
    useCaseTelemetry,
    lifeCycleSimulation: {
      populatedCount: agg?.lifeCyclePopulatedCount ?? cis.filter((c) => Boolean(c.lifeCycleStage)).length,
      emptyCount: agg?.lifeCycleEmptyCount ?? cis.filter((c) => !c.lifeCycleStage).length,
      mappingRulesCount: lifeCycleMappingRows,
      collisionRiskCount: lcCollisionRiskCount,
      readyToMapCount: lcReadyToMapCount,
      items: lcSimItems,
    },
    baRationalizationCandidates,
    manualSourceSummary: {
      totalCisInInstance,
      emptySourceCount,
      manualEntryCount,
      unknownSourceCount,
      automatedCount,
      distribution: dist,
    },
    foundationAudit,
    businessProcessAudit: {
      processCisCount: bizProcRows,
      m2mLinksCount: bizProcM2mRows,
      unlinkedProcesses,
      cisWithLegacyFieldCount,
    },
    ireRulesSummary,
    capabilityBacklogMatrix,
  };
}
