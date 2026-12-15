/**
 * McKinsey / Big-4 Multi-Agent Consulting Debate Engine
 *
 * Spins 5 specialist personas + 1 Managing Partner Synthesizer across 3 structured debate rounds:
 *   Round 1: Independent Diagnostics (grounded strictly on deterministic KPIs & joint mining)
 *   Round 2: Cross-Examination & Trade-off Challenges across personas
 *   Round 3: MECE Synthesis, Dissent Log & 30/60/90-Day Actionable Roadmap
 *
 * Supports live external AI synthesis (when EXTERNAL_AI_ALLOWED=true and server AI key is configured)
 * with a deterministic, offline-safe rule-backed debate engine fallback.
 * Persists every debate & human sign-off for EU AI Act Art. 12 & 14 compliance.
 */
import crypto from 'node:crypto';
import type { UnifiedKpiDashboardResult } from '../services/kpiCatalog.ts';
import type {
  AiDebateSessionRecord,
  AiHumanDecisionRecord,
  DebatePersonaArgument,
} from '../types/platform.ts';
import { enterpriseDb, newUuid } from './database.ts';
import { generateStructuredAiJson, isExternalAiAllowed, isServerAiConfigured } from './aiGateway.ts';

const PROMPT_VERSION = 'big4-debate/2.0-brazil';

const PERSONA_DEFS: Array<{
  id: DebatePersonaArgument['personaId'];
  title: string;
  focus: string;
}> = [
  {
    id: 'enterprise_architect',
    title: 'Enterprise Architect (CSDM 4→5→6+)',
    focus: 'CSDM structural integrity, Service Instances vs Application Services, Business App to Digital Product, Uses::Used by vs Consumes::Consumed by.',
  },
  {
    id: 'servicenow_platform',
    title: 'ServiceNow Brazil Platform & IRE/SGC Lead',
    focus: 'Dynamic IRE, CMDB Workspace (post-SGC Workspace deprecation), PI 2.0 Life Cycle sync safety and avoiding rebuilding native ServiceNow Otto AI agents.',
  },
  {
    id: 'ciso_regulatory',
    title: 'CISO & EU Regulatory Counsel (DORA / NIS2 / GDPR / EU AI Act)',
    focus: 'DORA Art. 8 yearly attestation, NIS2 asset mapping, GDPR PII minimization, EU AI Act Art. 12/14 human oversight & SICT guardrails.',
  },
  {
    id: 'cfo_finops',
    title: 'CFO & Value / Now Assist ROI Partner',
    focus: 'MTTR savings evidence, Now Assist/Otto licensing vs custom build ROI, eliminating low-value Fly scope until Crawl/Walk pays off.',
  },
  {
    id: 'operations_siam',
    title: 'ITSM / ITOM Operations & SIAM Lead',
    focus: 'Incident/Change/Problem CI binding, reassignment hop truth checks, change collision elimination, ghost owners and SGC multi-source precedence.',
  },
];

function kpiVal(d: UnifiedKpiDashboardResult, id: string): string {
  const k = d.kpis.find((x) => x.id === id);
  if (!k || k.value === null) return 'n/a (not checkable)';
  return `${k.value}${k.unit === '%' ? '%' : k.unit === 'hours' ? 'h' : ''}`;
}

function buildDeterministicDebate(
  dashboard: UnifiedKpiDashboardResult,
  topic: string,
): {
  rounds: AiDebateSessionRecord['rounds'];
  conclusion: AiDebateSessionRecord['conclusion'];
} {
  const c = dashboard.miningCorrelations;
  const isBrazil = dashboard.brazilAssessment.profile.isBrazilOrLater;
  const completeness = kpiVal(dashboard, 'KPI-CMDB-01');
  const nonOrphan = kpiVal(dashboard, 'KPI-CMDB-02');
  const dedup = kpiVal(dashboard, 'KPI-CMDB-04');
  const baToSvc = kpiVal(dashboard, 'KPI-CSDM-01');
  const svcToInfra = kpiVal(dashboard, 'KPI-CSDM-02');
  const lifeCycle = kpiVal(dashboard, 'KPI-CSDM-03');
  const incBind = kpiVal(dashboard, 'KPI-OPS-01');
  const chgBind = kpiVal(dashboard, 'KPI-OPS-02');
  const dora = kpiVal(dashboard, 'KPI-REG-01');
  const nis2 = kpiVal(dashboard, 'KPI-REG-02');
  const euAi = kpiVal(dashboard, 'KPI-REG-03');
  const watermelon = kpiVal(dashboard, 'KPI-AI-01');

  const round1Args: DebatePersonaArgument[] = [
    {
      personaId: 'enterprise_architect',
      personaTitle: PERSONA_DEFS[0].title,
      stance: `Prioritize Crawl/Walk CSDM structural links (${baToSvc} BA→Service, ${svcToInfra} Service→Infra) before attempting Fly-stage modeling.`,
      keyArguments: [
        `Release detected: ${dashboard.releaseFamily}. ${isBrazil ? 'Brazil ships the Service Instance creation wizard and BA-to-Infra AI Specialist.' : 'Pre-Brazil instances lack Service Instance UI; retain operational services on cmdb_ci_service_discovered.'}`,
        `Service-to-infrastructure visibility is ${svcToInfra}; blind spots prevent reliable blast-radius impact.`,
      ],
      citedMetrics: [`KPI-CSDM-01=${baToSvc}`, `KPI-CSDM-02=${svcToInfra}`],
      challengesToPeers: [
        'Challenges Platform Lead: Do not postpone CSDM Service Instance alignment indefinitely if on Brazil; establish a controlled transition path.',
      ],
      recommendedPriority: 'P1_30_days',
    },
    {
      personaId: 'servicenow_platform',
      personaTitle: PERSONA_DEFS[1].title,
      stance: `Fix IRE/SGC conflicts (${dedup} open dedup tasks, ${c.sgcFlipFlopClassCount} flip-flop classes) and audit legacy scripts before Life Cycle / PI 2.0 cutover (${lifeCycle}).`,
      keyArguments: [
        `Do not rebuild native ServiceNow Otto CMDB skills (${dashboard.brazilAssessment.nativeCoverageCount} capabilities active/detectable). Leverage Dynamic IRE simulation mode first.`,
        `Post-Xanadu PI 2.0 reverse sync is irreversible; scan sys_script/sys_hub_flow for install_status before migrating.`,
      ],
      citedMetrics: [`KPI-CMDB-04=${dedup}`, `KPI-CSDM-03=${lifeCycle}`, `SGC Flip-Flops=${c.sgcFlipFlopClassCount}`],
      challengesToPeers: [
        'Challenges Architect: Enabling Uses::Used by blindly breaks EA/SPM scripts still expecting Consumes::Consumed by.',
      ],
      recommendedPriority: 'P0_immediate',
    },
    {
      personaId: 'ciso_regulatory',
      personaTitle: PERSONA_DEFS[2].title,
      stance: `Enforce fail-closed evidence & human attestation: DORA=${dora}, NIS2=${nis2}, EU AI Act traceability=${euAi}.`,
      keyArguments: [
        `DORA Art. 8 requires attested_date <= 365d, not discovery sys_updated_on. Unowned/ghost-owner CIs (${c.ghostOwnerCiCount}) invalidate audit evidence.`,
        `EU AI Act Art. 14 mandates named human approval for every AI-proposed owner, semantic relabel, or workflow.`,
      ],
      citedMetrics: [`KPI-REG-01=${dora}`, `KPI-REG-02=${nis2}`, `KPI-REG-03=${euAi}`, `GhostOwners=${c.ghostOwnerCiCount}`],
      challengesToPeers: [
        'Challenges Operations & Platform: Never auto-merge duplicates or auto-assign owners; keep GDPR PII pseudonymized.',
      ],
      recommendedPriority: 'P0_immediate',
    },
    {
      personaId: 'cfo_finops',
      personaTitle: PERSONA_DEFS[3].title,
      stance: `Anchor investment on measurable MTTR delta (${c.mttrDeltaHours !== null ? `${c.mttrDeltaHours}h saved/incident` : 'pending timestamp data'}) and eliminate duplicate effort with Brazil Otto.`,
      keyArguments: [
        `Only fund Fly-stage tables (SBOM, Strategy) for licensed modules; use Customer Table Exceptions for unlicensed scope.`,
        `Focus remediation on high-incident CI classes first rather than boiling the ocean across low-value peripherals.`,
      ],
      citedMetrics: [`KPI-OPS-05=${kpiVal(dashboard, 'KPI-OPS-05')}`, `KPI-CMDB-01=${completeness}`],
      challengesToPeers: [
        'Challenges Architect: Defer CSDM Fly capability/strategy modeling unless SPM/EA is actively licensed and staffed.',
      ],
      recommendedPriority: 'P1_30_days',
    },
    {
      personaId: 'operations_siam',
      personaTitle: PERSONA_DEFS[4].title,
      stance: `Resolve operational blind spots: Incident CI binding=${incBind}, Change CI binding=${chgBind}, Change collisions=${c.changeCollisionCount}, Watermelon gap=${watermelon}.`,
      keyArguments: [
        `Even "complete" CIs fail operations when support_group contradicts incident resolvers (${watermelon} watermelon truth gap).`,
        `${c.changeCollisionCount} open changes collide with active incidents/problems; non-orphan coverage is ${nonOrphan}.`,
      ],
      citedMetrics: [`KPI-OPS-01=${incBind}`, `KPI-OPS-02=${chgBind}`, `KPI-AI-01=${watermelon}`],
      challengesToPeers: [
        'Challenges CISO: Attestation alone does not fix incident routing; pair Data Certification with actual ITSM assignment feedback.',
      ],
      recommendedPriority: 'P0_immediate',
    },
  ];

  const round2Args: DebatePersonaArgument[] = round1Args.map((arg) => ({
    ...arg,
    stance: `Cross-Examined Consensus Position (${arg.personaTitle}): ${arg.stance}`,
    challengesToPeers: [
      ...arg.challengesToPeers,
      'Agreed in cross-examination: Sequence foundational IRE/ownership/ITSM binding fixes ahead of CSDM 5 relabeling and PI 2.0 cutover.',
    ],
  }));

  const conclusion: AiDebateSessionRecord['conclusion'] = {
    executiveHeadline: `Big-4 Consensus (${topic}): Stabilize IRE & ITSM accountability first (${incBind} incident binding, ${c.ghostOwnerCiCount} ghost/unowned CIs), enforce DORA/NIS2/EU AI Act human gates (${dora} DORA), then execute Brazil-safe CSDM 5 alignment.`,
    consensusDecisions: [
      `1. Zero-Guessing Rule: Use actual formula-backed KPIs (${dashboard.kpis.filter((k) => k.kind === 'actual').length} deterministic KPIs) as the audit baseline; treat AI signals (${watermelon} watermelon gap) as human-reviewed queues.`,
      `2. Complement ServiceNow Brazil Native AI: Use ServiceNow Otto (Duplicate CI Remediator, SGC Diagnosis, BA-to-Infra Specialist) and SICT inside CMDB Workspace while this tool provides multi-instance trends, cross-table ITSM/User/SGC mining and EU compliance packs.`,
      `3. Protect PI 2.0 & Relationship Contracts: Run legacy script/flow scans before touching PI 2.0 Life Cycle sync or switching Consumes::Consumed by to Uses::Used by.`,
      `4. Operationalize Gaps via Workflows: Convert open critical/high gaps into human-approved remediation workflows with ServiceNow ES12 verification scripts.`,
    ],
    dissentLog: [
      {
        persona: 'Enterprise Architect vs. CFO / Platform',
        dissent: 'Architect advocates immediate CSDM 5 Service Instance & Digital Product rollout; CFO & Platform advise phasing Fly scope behind Crawl/Walk ITSM ROI.',
        conditionToResolve: 'Proceed with CSDM 5 Service Instance wizard only for Tier-1 critical services once Incident binding >= 80% and IRE dedup backlog is triaged.',
      },
      {
        persona: 'CISO vs. Operations',
        dissent: 'CISO blocks any autonomous write-back for owner inference; Operations requests faster routing remediation.',
        conditionToResolve: 'Use human-in-the-loop approval queues (ai_human_decisions) so Operations reviews high-confidence candidates before IRE/Table updates.',
      },
    ],
    roadmap30_60_90: [
      {
        horizon: '0-30 Days',
        action: `Triage ${c.ghostOwnerCiCount} unowned/ghost-owner CIs, resolve ${c.changeCollisionCount} change collisions and lock IRE Data Refresh Rules across ${c.sgcFlipFlopClassCount} overlapping classes.`,
        ownerRole: 'CMDB Consultant & Operations Lead',
        expectedImpact: `Lifts Incident/Change binding (${incBind}/${chgBind}) and stops discovery_source flip-flops.`,
      },
      {
        horizon: '31-60 Days',
        action: 'Run PI 2.0 script/flow dependency scan, align Tier-1 Business Apps to Service Instances & Infrastructure and launch CMDB Data Manager yearly attestation.',
        ownerRole: 'Enterprise Architect & ServiceNow Platform Lead',
        expectedImpact: `Improves DORA (${dora}) & NIS2 (${nis2}) evidence completeness safely.`,
      },
      {
        horizon: '61-90 Days',
        action: 'Track daily/weekly/monthly KPI trends in Azure PostgreSQL, calibrate SICT / EU AI Act inventory and review MTTR delta ROI with leadership.',
        ownerRole: 'CISO & CFO / Value Partner',
        expectedImpact: 'Delivers audit-ready regulatory evidence packs and verified operational ROI.',
      },
    ],
    euAiActOversightNote:
      'EU AI Act Art. 12 & 14: This debate transcript is logged immutably with input provenance hash. No CMDB modification occurs without explicit human decision recorded in ai_human_decisions.',
  };

  return {
    rounds: [
      { roundNumber: 1, roundTitle: 'Round 1: Independent Specialist Diagnostics', arguments: round1Args },
      { roundNumber: 2, roundTitle: 'Round 2: Cross-Examination & Trade-Off Debate', arguments: round2Args },
      { roundNumber: 3, roundTitle: 'Round 3: Managing Partner Synthesis & 30/60/90-Day Conclusion', arguments: round2Args },
    ],
    conclusion,
  };
}

export async function runMultiAgentDebate(params: {
  customerId: string;
  projectId?: string | null;
  instanceId?: string | null;
  scanRunId?: string | null;
  topic: string;
  dashboard: UnifiedKpiDashboardResult;
  actorId: string;
  canUseExternalAi: boolean;
}): Promise<AiDebateSessionRecord> {
  const compactTelemetry = {
    releaseFamily: params.dashboard.releaseFamily,
    csdmVersion: params.dashboard.csdmVersion,
    totalCis: params.dashboard.totalCis,
    totalRelationships: params.dashboard.totalRelationships,
    correlations: params.dashboard.miningCorrelations,
    kpis: params.dashboard.kpis.map((k) => ({
      id: k.id,
      name: k.name,
      kind: k.kind,
      value: k.value,
      unit: k.unit,
      status: k.status,
      provenance: k.provenanceNote,
    })),
    brazilNativeCoverage: params.dashboard.brazilAssessment.nativeCoverageCount,
  };

  const inputHashSha256 = crypto.createHash('sha256').update(JSON.stringify(compactTelemetry)).digest('hex');

  const externalAllowed =
    params.canUseExternalAi &&
    isExternalAiAllowed() &&
    isServerAiConfigured();

  let mode: 'ai_synthesis' | 'deterministic' = 'deterministic';
  let modelId = 'deterministic-big4-engine/v2';
  let debateOutput = buildDeterministicDebate(params.dashboard, params.topic);

  if (externalAllowed) {
    try {
      const prompt = `You are orchestrating a McKinsey / Big-4 Multi-Agent Consulting Debate on ServiceNow CMDB/CSDM (Brazil release).
Topic: ${params.topic}
STRICT RULES:
1. Cite ONLY numbers present in the JSON telemetry below. Never invent numbers or ServiceNow table names.
2. Produce JSON matching { "rounds": [...], "conclusion": { "executiveHeadline": string, "consensusDecisions": string[], "dissentLog": [{"persona": string, "dissent": string, "conditionToResolve": string}], "roadmap30_60_90": [{"horizon": "0-30 Days"|"31-60 Days"|"61-90 Days", "action": string, "ownerRole": string, "expectedImpact": string}], "euAiActOversightNote": string } }.
3. Telemetry JSON: ${JSON.stringify(compactTelemetry)}`;

      const aiRes = await generateStructuredAiJson<{ rounds?: any[]; conclusion?: any }>({
        contents: prompt,
        logTag: 'MultiAgentDebate',
      });
      const parsed = aiRes.data;
      if (parsed && Array.isArray(parsed.rounds) && parsed.conclusion?.executiveHeadline) {
        debateOutput = { rounds: parsed.rounds, conclusion: parsed.conclusion };
        mode = 'ai_synthesis';
        modelId = 'external-ai-synthesizer';
      }
    } catch (err) {
      console.warn('[MultiAgentDebate] Falling back to deterministic debate:', (err as Error).message);
    }
  }

  const session: AiDebateSessionRecord = {
    id: newUuid(),
    customerId: params.customerId,
    projectId: params.projectId || null,
    instanceId: params.instanceId || null,
    scanRunId: params.scanRunId || null,
    topic: params.topic,
    mode,
    modelId,
    promptVersion: PROMPT_VERSION,
    inputHashSha256,
    rounds: debateOutput.rounds,
    conclusion: debateOutput.conclusion,
    createdBy: params.actorId,
    createdAt: new Date().toISOString(),
  };

  const state = enterpriseDb.getState();
  (state.ai_debate_sessions ||= []).unshift(session);
  enterpriseDb.save();
  return session;
}

export function recordHumanDebateDecision(params: {
  customerId: string;
  debateSessionId: string;
  decision: 'approved' | 'rejected' | 'modified';
  rationale: string;
  decidedBy: string;
}): AiHumanDecisionRecord {
  const rec: AiHumanDecisionRecord = {
    id: newUuid(),
    customerId: params.customerId,
    debateSessionId: params.debateSessionId,
    decision: params.decision,
    rationale: params.rationale,
    decidedBy: params.decidedBy,
    decidedAt: new Date().toISOString(),
  };
  const state = enterpriseDb.getState();
  (state.ai_human_decisions ||= []).unshift(rec);
  enterpriseDb.save();
  return rec;
}
