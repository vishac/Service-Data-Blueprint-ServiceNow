/**
 * CI Compass assurance engine: the product's core.
 *
 * Answers three questions per business service, from the CMDB data the app has already read:
 *  1. Can an AI agent safely act on this service? (agent readiness gate)
 *  2. Could we evidence it to a regulator? (DORA Art. 8 / register-style and NIS2 asset checks)
 *  3. Who must fix each gap? (fix items with the accountable owner from the CMDB)
 * and produces a score record (counts and percentages only, never CI rows) that is saved after
 * every scan for trend and cross-instance benchmarks.
 *
 * Rules:
 *  - Read-only. Nothing here writes to ServiceNow or anywhere else.
 *  - No invented figures. A check that the data cannot answer is "not_checkable", never a guess.
 *  - Thresholds are CI Compass's own rule set (SCORE_VERSION), a stated judgment. They are not
 *    ServiceNow requirements and not regulatory thresholds.
 *  - Pure TypeScript with no browser or server imports, so the server and the UI score the same way.
 */
import type { CiRelationship, ConfigurationItem, PdiConfig, PdiOperationalData } from '../types/csdm';
import { APP_CATEGORIES, SERVICE_CATEGORIES, buildAdjacency, hasText, looksLikeDemo, pct, sampledTables, scopeCis, walk } from './insightGraph';

// /2 (Dec 2026): the DORA yearly review reads CI attestation, not sys_updated_on. Not comparable with /1.
export const SCORE_VERSION = 'ci-compass-assurance/2';

/** Days after which a record counts as stale for agents (operational use). Rule-set judgment. */
export const AGENT_FRESH_DAYS = 90;
/** DORA Art. 8 asks for review "at least yearly": a record untouched for longer is flagged. */
export const REGULATORY_FRESH_DAYS = 365;
/** Share of loaded incidents that must name a CI or service before an incident agent can route. */
export const INCIDENT_LINK_THRESHOLD = 80;

export type CheckStatus = 'pass' | 'fail' | 'not_checkable';
export type GateStatus = 'ready' | 'partial' | 'blocked' | 'unknown';
export type Pillar = 'agent' | 'regulatory';

export type CheckId =
  | 'owner'
  | 'support_group'
  | 'criticality_set'
  | 'mapped_infra'
  | 'dependency_owners'
  | 'fresh_operational'
  | 'fresh_yearly'
  | 'attested_yearly'
  | 'discovered_infra'
  | 'provider_named';

export const CHECK_LABELS: Record<CheckId, { label: string; fix: string; field: string }> = {
  owner: { label: 'Named owner', fix: 'Set an accountable owner (owned_by).', field: 'owned_by' },
  support_group: { label: 'Support group', fix: 'Set the support group that receives incidents.', field: 'support_group' },
  criticality_set: { label: 'Criticality set', fix: 'Set business criticality so scope and priority are known.', field: 'busines_criticality' },
  mapped_infra: {
    label: 'Mapped to infrastructure',
    fix: 'Map the service down to the infrastructure it runs on (relationships to servers, databases or cloud resources).',
    field: 'cmdb_rel_ci',
  },
  dependency_owners: { label: 'Dependencies owned', fix: 'Give every CI this service depends on an owner.', field: 'owned_by (dependencies)' },
  fresh_operational: {
    label: `Updated within ${AGENT_FRESH_DAYS} days`,
    fix: `Refresh the service or its infrastructure records: one or more were not updated in ${AGENT_FRESH_DAYS} days.`,
    field: 'sys_updated_on',
  },
  fresh_yearly: {
    label: 'Updated within a year',
    fix: 'Refresh the service and its supporting records: one or more were not updated in over a year.',
    field: 'sys_updated_on',
  },
  attested_yearly: {
    label: 'Attested within a year',
    fix: 'Have the owners attest the service and its supporting CIs (CMDB Data Manager attestation policy) at least yearly. An update date is not a review.',
    field: 'attested_date, attestation_status',
  },
  discovered_infra: {
    label: 'Infrastructure discovered',
    fix: 'Bring the supporting infrastructure under discovery or a Service Graph Connector instead of manual entry.',
    field: 'discovery_source',
  },
  provider_named: {
    label: 'ICT provider named',
    fix: 'Name the vendor (ICT third-party provider) on each supporting business application.',
    field: 'vendor',
  },
};

export interface AgentUseCase {
  id: 'incident_routing' | 'change_risk' | 'service_impact';
  label: string;
  question: string;
  checks: CheckId[];
  /** Instance-level precondition: incidents must name a CI or service. */
  needsIncidentLinkage?: boolean;
}

/** CI Compass rule set v1: which CMDB facts each kind of agent needs before it can act on a service. */
export const AGENT_USE_CASES: AgentUseCase[] = [
  {
    id: 'incident_routing',
    label: 'Incident routing and summary agents',
    question: 'Can an agent route and summarise incidents on this service to the right team?',
    checks: ['owner', 'support_group'],
    needsIncidentLinkage: true,
  },
  {
    id: 'change_risk',
    label: 'Change risk and approval agents',
    question: 'Can an agent judge the risk of a change on this service?',
    checks: ['criticality_set', 'mapped_infra', 'dependency_owners', 'fresh_operational'],
  },
  {
    id: 'service_impact',
    label: 'Service impact answers',
    question: 'Can an agent say which business services an outage hits?',
    checks: ['mapped_infra', 'fresh_operational'],
  },
];

export interface RegulatoryCheck {
  id: string;
  framework: 'DORA' | 'NIS2';
  reference: string;
  label: string;
  check: CheckId;
}

/**
 * Regulatory checks the CMDB can evidence. Each maps one CMDB fact to the duty it supports.
 * DORA Art. 8: identify and document ICT-supported business functions, the information and ICT
 * assets supporting them, their interdependencies, reviewed at least yearly. Register of
 * information: ICT third-party providers per function. NIS2 Implementing Regulation 2024/2690,
 * section 12: an inventory of services and the assets that support them.
 */
export const REGULATORY_CHECKS: RegulatoryCheck[] = [
  { id: 'dora_owner', framework: 'DORA', reference: 'Art. 8(1) identify and document functions', label: 'Function has an accountable owner', check: 'owner' },
  { id: 'dora_assets', framework: 'DORA', reference: 'Art. 8(1), 8(4) supporting ICT assets', label: 'Supporting ICT assets identified', check: 'mapped_infra' },
  { id: 'dora_interdeps', framework: 'DORA', reference: 'Art. 8(4) links and interdependencies', label: 'Dependencies identified and owned', check: 'dependency_owners' },
  // A review needs a reviewer's attestation: sys_updated_on moves whenever discovery touches a record.
  { id: 'dora_review', framework: 'DORA', reference: 'Art. 8(1) review at least yearly', label: 'Records attested within a year', check: 'attested_yearly' },
  { id: 'dora_provider', framework: 'DORA', reference: 'Register of information: ICT third-party providers', label: 'ICT provider named on supporting applications', check: 'provider_named' },
  { id: 'nis2_support', framework: 'NIS2', reference: 'CIR 2024/2690 s.12: assets supporting each service', label: 'Service mapped to the assets that support it', check: 'mapped_infra' },
  { id: 'nis2_discovered', framework: 'NIS2', reference: 'CIR 2024/2690 s.12: complete, accurate inventory', label: 'Supporting assets discovered, not hand-typed', check: 'discovered_infra' },
];

/** Duties the CMDB cannot evidence. Shown so nobody assumes the pack covers them. */
export const NOT_CHECKABLE_FROM_CMDB: string[] = [
  'Contractual arrangements with ICT providers (register of information contract templates)',
  'Provider legal entity identifiers (LEI) and their validity against GLEIF',
  'Exit strategies and substitutability of ICT providers',
  'ICT risk assessments, resilience testing and incident reporting',
  'Which functions are critical or important: a business decision the client must confirm',
];

export interface CheckResult {
  id: CheckId;
  status: CheckStatus;
  detail: string;
}

export interface ServiceAssessment {
  ciId: string;
  name: string;
  ciClass: string;
  critical: boolean;
  owner: string;
  supportGroup: string;
  checks: Record<CheckId, CheckResult>;
  agent: Record<AgentUseCase['id'], CheckStatus>;
  regulatory: Record<string, CheckStatus>;
}

export interface UseCaseGate {
  id: AgentUseCase['id'];
  label: string;
  question: string;
  status: GateStatus;
  passing: number;
  assessed: number;
  percent: number | null;
  blockers: { check: CheckId; services: number }[];
  instanceBlocker?: string;
}

export interface RegulatoryCheckSummary extends RegulatoryCheck {
  passing: number;
  failing: number;
  notCheckable: number;
  percent: number | null;
}

export interface FixItem {
  key: string;
  ciId: string;
  ciName: string;
  ciClass: string;
  check: CheckId;
  checkLabel: string;
  action: string;
  field: string;
  pillars: Pillar[];
  critical: boolean;
  /** Who is accountable in the CMDB: owner, else support group, else nobody. */
  accountable: string;
  severity: 'high' | 'medium';
}

export interface AssuranceScores {
  /** Percentage of assessed services passing each agent use case. */
  agent: Record<AgentUseCase['id'], number | null>;
  agentOverall: number | null;
  dora: number | null;
  nis2: number | null;
  ownership: number | null;
  impactVisibility: number | null;
  overall: number | null;
}

export interface AssuranceResult {
  scoreVersion: string;
  generatedAt: string;
  population: { cis: number; servicesAndApps: number; criticalServices: number; relationships: number; infraCis: number };
  regulatoryScope: 'criticality' | 'none';
  incidentLinkage: { loaded: number; linked: number; percent: number | null };
  infraMappedUp: { total: number; mapped: number; percent: number | null };
  services: ServiceAssessment[];
  gates: UseCaseGate[];
  regulatory: RegulatoryCheckSummary[];
  fixes: FixItem[];
  scores: AssuranceScores;
  trust: { live: boolean; demoLikePercent: number | null; sampledTables: string[]; providerFieldRead: boolean; datesKnown: boolean };
}

export interface AssuranceInput {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  pdiConfig?: PdiConfig;
  now?: Date;
}

const CRITICAL = new Set(['mission_critical', 'business_critical']);

function ageDays(ci: ConfigurationItem, now: Date): number | null {
  if (typeof ci.lastDiscoveredDaysAgo === 'number' && Number.isFinite(ci.lastDiscoveredDaysAgo) && ci.sysUpdatedOn) {
    return ci.lastDiscoveredDaysAgo;
  }
  const raw = ci.sysUpdatedOn || (ci.attributes?.lastUpdated as string | undefined);
  if (!raw) return null;
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - d.getTime()) / 86400000));
}

/** Days since the CI was attested (cmdb_ci.attested_date), or null when it never was. */
function attestedAgeDays(ci: ConfigurationItem, now: Date): number | null {
  const raw = String(ci.attributes?.attestedDate ?? '').trim();
  if (!raw) return null;
  const d = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - d.getTime()) / 86400000));
}

const vendorOf = (ci: ConfigurationItem): string | undefined => {
  const v = ci.attributes?.vendor;
  return typeof v === 'string' ? v : undefined;
};

function gateStatus(percent: number | null): GateStatus {
  if (percent === null) return 'unknown';
  if (percent >= 90) return 'ready';
  if (percent >= 60) return 'partial';
  return 'blocked';
}

function summarise(statuses: CheckStatus[]): CheckStatus {
  if (statuses.includes('fail')) return 'fail';
  if (statuses.includes('not_checkable')) return 'not_checkable';
  return 'pass';
}

function mean(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => x !== null);
  if (!v.length) return null;
  return Math.round(v.reduce((a, b) => a + b, 0) / v.length);
}

export function computeAssurance(input: AssuranceInput): AssuranceResult {
  const now = input.now ?? new Date();
  const scoped = scopeCis(input.cis, input.pdiConfig);
  const byId = new Map(scoped.map((c) => [c.id, c]));
  const adj = buildAdjacency(input.relationships);
  const servicesAndApps = scoped.filter((c) => SERVICE_CATEGORIES.has(c.category) || APP_CATEGORIES.has(c.category));
  const criticalCount = servicesAndApps.filter((c) => CRITICAL.has(c.criticality)).length;
  const infra = scoped.filter((c) => c.tier >= 4);
  const providerFieldRead = scoped.some((c) => c.attributes && Object.prototype.hasOwnProperty.call(c.attributes, 'vendor'));
  const datesKnown = scoped.some((c) => ageDays(c, now) !== null);
  const attestationFieldRead = scoped.some((c) => c.attributes && Object.prototype.hasOwnProperty.call(c.attributes, 'attestedDate'));

  const reachedFromServices = new Set<string>();
  const services: ServiceAssessment[] = servicesAndApps.map((s) => {
    const depIds = walk(s.id, adj.down, 3000);
    depIds.forEach((id) => reachedFromServices.add(id));
    const deps = Array.from(depIds)
      .map((id) => byId.get(id))
      .filter(Boolean) as ConfigurationItem[];
    const infraDeps = deps.filter((d) => d.tier >= 4);
    const appDeps = [s, ...deps].filter((d) => d.category === 'business_application');
    const result = (id: CheckId, status: CheckStatus, detail: string): CheckResult => ({ id, status, detail });

    const ages = [s, ...infraDeps].map((c) => ageDays(c, now));
    const knownAges = ages.filter((a): a is number => a !== null);
    const oldest = knownAges.length ? Math.max(...knownAges) : null;
    const freshness = (limit: number, id: CheckId): CheckResult =>
      oldest === null
        ? result(id, 'not_checkable', 'No update dates were loaded for this service or its infrastructure.')
        : oldest <= limit
        ? result(id, 'pass', `Oldest record ${oldest} day(s) old.`)
        : result(id, 'fail', `Oldest record ${oldest} day(s) old (limit ${limit}).`);

    const attestation = (): CheckResult => {
      if (!attestationFieldRead) {
        return result(
          'attested_yearly',
          'not_checkable',
          'No CI attestation data was loaded (attested_date). An update date is not a review, so the yearly review cannot be shown.',
        );
      }
      const items = [s, ...infraDeps];
      const rejected = items.filter((c) => /reject/i.test(String(c.attributes?.attestationStatus ?? '')));
      const attestedAges = items.map((c) => attestedAgeDays(c, now));
      const never = attestedAges.filter((a) => a === null).length;
      const known = attestedAges.filter((a): a is number => a !== null);
      const oldestAttested = known.length ? Math.max(...known) : null;
      if (rejected.length) return result('attested_yearly', 'fail', `${rejected.length} of ${items.length} record(s) were rejected at attestation.`);
      if (never) return result('attested_yearly', 'fail', `${never} of ${items.length} record(s) were never attested.`);
      if (oldestAttested !== null && oldestAttested > REGULATORY_FRESH_DAYS) {
        return result('attested_yearly', 'fail', `Oldest attestation ${oldestAttested} day(s) ago (limit ${REGULATORY_FRESH_DAYS}).`);
      }
      return result('attested_yearly', 'pass', `All ${items.length} record(s) attested; oldest ${oldestAttested ?? 0} day(s) ago.`);
    };

    const unownedDeps = deps.filter((d) => !hasText(d.owner) && !hasText(d.supportGroup));
    const undiscovered = infraDeps.filter((d) => !hasText(d.discoverySource));
    const appsWithoutVendor = appDeps.filter((a) => !hasText(vendorOf(a)));

    const checks: Record<CheckId, CheckResult> = {
      owner: hasText(s.owner) ? result('owner', 'pass', s.owner) : result('owner', 'fail', 'No owner.'),
      support_group: hasText(s.supportGroup)
        ? result('support_group', 'pass', s.supportGroup!)
        : result('support_group', 'fail', 'No support group.'),
      criticality_set:
        s.criticality && s.criticality !== 'unspecified'
          ? result('criticality_set', 'pass', s.criticality.replace(/_/g, ' '))
          : result('criticality_set', 'fail', 'Criticality not set.'),
      mapped_infra: infraDeps.length
        ? result('mapped_infra', 'pass', `${infraDeps.length} infrastructure CI(s) reached.`)
        : result('mapped_infra', 'fail', 'No relationship path to any infrastructure CI.'),
      dependency_owners: !deps.length
        ? result('dependency_owners', 'fail', 'No dependencies are mapped, so none can be owned.')
        : unownedDeps.length
        ? result('dependency_owners', 'fail', `${unownedDeps.length} of ${deps.length} dependency CI(s) have no owner or support group.`)
        : result('dependency_owners', 'pass', `All ${deps.length} dependency CI(s) owned.`),
      fresh_operational: freshness(AGENT_FRESH_DAYS, 'fresh_operational'),
      fresh_yearly: freshness(REGULATORY_FRESH_DAYS, 'fresh_yearly'),
      attested_yearly: attestation(),
      discovered_infra: !infraDeps.length
        ? result('discovered_infra', 'fail', 'No supporting infrastructure is mapped.')
        : undiscovered.length
        ? result('discovered_infra', 'fail', `${undiscovered.length} of ${infraDeps.length} infrastructure CI(s) have no discovery source.`)
        : result('discovered_infra', 'pass', `All ${infraDeps.length} discovered.`),
      provider_named: !providerFieldRead
        ? result('provider_named', 'not_checkable', 'The loaded data has no vendor field. Rescan ServiceNow to read it.')
        : !appDeps.length
        ? result('provider_named', 'not_checkable', 'No business application is linked to this service.')
        : appsWithoutVendor.length
        ? result('provider_named', 'fail', `${appsWithoutVendor.length} of ${appDeps.length} business application(s) name no vendor.`)
        : result('provider_named', 'pass', `All ${appDeps.length} business application(s) name a vendor.`),
    };

    const agent = Object.fromEntries(
      AGENT_USE_CASES.map((u) => [u.id, summarise(u.checks.map((c) => checks[c].status))]),
    ) as Record<AgentUseCase['id'], CheckStatus>;
    const regulatory = Object.fromEntries(REGULATORY_CHECKS.map((r) => [r.id, checks[r.check].status]));

    return {
      ciId: s.id,
      name: s.name,
      ciClass: s.ciClass || s.category,
      critical: CRITICAL.has(s.criticality),
      owner: hasText(s.owner) ? s.owner : '',
      supportGroup: hasText(s.supportGroup) ? s.supportGroup! : '',
      checks,
      agent,
      regulatory,
    };
  });

  // ---------- Instance-level facts ----------
  const incidents = input.operationalData?.incidents ?? [];
  const linked = incidents.filter((i) => i.cmdbCiId || i.businessServiceId).length;
  const linkPct = pct(linked, incidents.length);
  const incidentLinkage = { loaded: incidents.length, linked, percent: linkPct };

  const infraMapped = infra.filter((c) => reachedFromServices.has(c.id)).length;
  const infraMappedUp = { total: infra.length, mapped: infraMapped, percent: pct(infraMapped, infra.length) };

  // ---------- Agent gates ----------
  const gates: UseCaseGate[] = AGENT_USE_CASES.map((u) => {
    const assessed = services.filter((s) => s.agent[u.id] !== 'not_checkable');
    const passing = assessed.filter((s) => s.agent[u.id] === 'pass').length;
    let percent = pct(passing, assessed.length);
    let instanceBlocker: string | undefined;
    if (u.needsIncidentLinkage) {
      if (incidentLinkage.loaded === 0) {
        instanceBlocker = 'No incidents loaded, so incident-to-service linkage cannot be checked.';
      } else if ((incidentLinkage.percent ?? 0) < INCIDENT_LINK_THRESHOLD) {
        instanceBlocker = `Only ${incidentLinkage.percent}% of loaded incidents name a CI or service (rule: at least ${INCIDENT_LINK_THRESHOLD}%). An agent cannot route the rest.`;
      }
    }
    const blockers = u.checks
      .map((c) => ({ check: c, services: services.filter((s) => s.checks[c].status === 'fail').length }))
      .filter((b) => b.services > 0)
      .sort((a, b) => b.services - a.services);
    let status = gateStatus(percent);
    if (instanceBlocker && incidentLinkage.loaded > 0) status = 'blocked';
    if (instanceBlocker && incidentLinkage.loaded === 0 && status !== 'blocked') status = 'unknown';
    if (!services.length) percent = null;
    return { id: u.id, label: u.label, question: u.question, status, passing, assessed: assessed.length, percent, blockers, instanceBlocker };
  });

  // ---------- Regulatory ----------
  const regScope = services.filter((s) => s.critical);
  const regulatory: RegulatoryCheckSummary[] = REGULATORY_CHECKS.map((r) => {
    const statuses = regScope.map((s) => s.regulatory[r.id]);
    const passing = statuses.filter((x) => x === 'pass').length;
    const failing = statuses.filter((x) => x === 'fail').length;
    const notCheckable = statuses.filter((x) => x === 'not_checkable').length;
    return { ...r, passing, failing, notCheckable, percent: pct(passing, passing + failing) };
  });
  const frameworkPct = (fw: 'DORA' | 'NIS2'): number | null => {
    if (!regScope.length) return null;
    const ids = REGULATORY_CHECKS.filter((r) => r.framework === fw).map((r) => r.id);
    const assessed = regScope.filter((s) => ids.every((id) => s.regulatory[id] !== 'not_checkable') || ids.some((id) => s.regulatory[id] === 'fail'));
    const pass = assessed.filter((s) => ids.every((id) => s.regulatory[id] === 'pass')).length;
    return pct(pass, assessed.length);
  };

  // ---------- Fix items ----------
  const fixes: FixItem[] = [];
  const agentChecks = new Set(AGENT_USE_CASES.flatMap((u) => u.checks));
  const regChecks = new Set(REGULATORY_CHECKS.map((r) => r.check));
  for (const s of services) {
    for (const c of Object.keys(s.checks) as CheckId[]) {
      if (s.checks[c].status !== 'fail') continue;
      const pillars: Pillar[] = [];
      if (agentChecks.has(c)) pillars.push('agent');
      if (s.critical && regChecks.has(c)) pillars.push('regulatory');
      if (!pillars.length) continue;
      fixes.push({
        key: `${s.ciId}:${c}`,
        ciId: s.ciId,
        ciName: s.name,
        ciClass: s.ciClass,
        check: c,
        checkLabel: CHECK_LABELS[c].label,
        action: `${CHECK_LABELS[c].fix} ${s.checks[c].detail}`.trim(),
        field: CHECK_LABELS[c].field,
        pillars,
        critical: s.critical,
        accountable: s.owner || s.supportGroup || '',
        severity: s.critical || pillars.includes('regulatory') ? 'high' : 'medium',
      });
    }
  }
  fixes.sort(
    (a, b) =>
      Number(b.severity === 'high') - Number(a.severity === 'high') ||
      Number(!a.accountable) - Number(!b.accountable) ||
      a.ciName.localeCompare(b.ciName),
  );

  // ---------- Scores ----------
  const agentScores = Object.fromEntries(gates.map((g) => [g.id, g.percent])) as Record<AgentUseCase['id'], number | null>;
  const owned = services.filter((s) => s.checks.owner.status === 'pass' && s.checks.support_group.status === 'pass').length;
  const mappedSvc = services.filter((s) => s.checks.mapped_infra.status === 'pass').length;
  const agentOverall = mean(Object.values(agentScores));
  const dora = frameworkPct('DORA');
  const nis2 = frameworkPct('NIS2');
  const ownership = pct(owned, services.length);
  const impactVisibility = pct(mappedSvc, services.length);
  const scores: AssuranceScores = {
    agent: agentScores,
    agentOverall,
    dora,
    nis2,
    ownership,
    impactVisibility,
    overall: mean([agentOverall, dora, nis2, ownership]),
  };

  const live = Boolean(input.pdiConfig?.connected && scoped.some((c) => c.id.startsWith('sn-') || c.dataSource === 'servicenow_pdi'));
  return {
    scoreVersion: SCORE_VERSION,
    generatedAt: now.toISOString(),
    population: {
      cis: scoped.length,
      servicesAndApps: services.length,
      criticalServices: criticalCount,
      relationships: input.relationships.length,
      infraCis: infra.length,
    },
    regulatoryScope: criticalCount ? 'criticality' : 'none',
    incidentLinkage,
    infraMappedUp,
    services,
    gates,
    regulatory,
    fixes,
    scores,
    trust: {
      live,
      demoLikePercent: pct(scoped.filter((c) => looksLikeDemo(c.name)).length, scoped.length),
      sampledTables: sampledTables(input.pdiConfig, input.operationalData, input.relationships).map((s) => s.table),
      providerFieldRead,
      datesKnown,
    },
  };
}

// ---------- Score record (saved per scan; benchmark-ready) ----------

export type ScoreSource = 'scan' | 'sync' | 'offline_import' | 'manual';

/** What is stored after each scan. Counts and percentages only: no CI names, ids or owners. */
export interface AssuranceScoreRecord {
  id: string;
  scoreVersion: string;
  takenAt: string;
  source: ScoreSource;
  /** Instance host name; shown only to people who can see that instance, anonymised in benchmarks. */
  instance: string;
  live: boolean;
  population: AssuranceResult['population'];
  scores: AssuranceScores;
  incidentLinkagePercent: number | null;
  demoLikePercent: number | null;
  sampledTables: string[];
  fixCount: number;
  takenBy?: string;
}

export function toScoreRecord(
  result: AssuranceResult,
  meta: { id: string; source: ScoreSource; instance: string; takenBy?: string },
): AssuranceScoreRecord {
  return {
    id: meta.id,
    scoreVersion: result.scoreVersion,
    takenAt: result.generatedAt,
    source: meta.source,
    instance: meta.instance,
    live: result.trust.live,
    population: { ...result.population },
    scores: { ...result.scores, agent: { ...result.scores.agent } },
    incidentLinkagePercent: result.incidentLinkage.percent,
    demoLikePercent: result.trust.demoLikePercent,
    sampledTables: [...result.trust.sampledTables],
    fixCount: result.fixes.length,
    ...(meta.takenBy ? { takenBy: meta.takenBy } : {}),
  };
}

export interface BenchmarkPeer {
  label: string;
  overall: number | null;
  takenAt: string;
  isYou: boolean;
}

export interface Benchmark {
  scoreVersion: string;
  /** Your instance first if it has a live reading, then anonymised peers. Peers only when pooling is allowed (see buildBenchmark). */
  peers: BenchmarkPeer[];
  /** Share of pooled instances (same score version) scoring at or below yours. null below the minimum cohort. */
  percentile: number | null;
  /** Instances in the pool: live, same rule set, with recorded consent. */
  instances: number;
  minPeers: number;
  /** Whether your instance's client has consented to pooling. Without it you see no peers (give to get). */
  youConsented: boolean;
  /** Why peers are hidden, when they are. */
  hiddenReason: 'no_consent' | 'cohort_too_small' | null;
}

/** Below this many pooled instances neither a percentile nor any peer score is shown. */
export const MIN_BENCHMARK_INSTANCES = 5;

/**
 * Anonymised benchmark. Rules (docs/ASSURANCE.md, "Pooling consent"):
 * - only live readings with this rule set; latest reading per instance;
 * - only instances whose client has consent recorded (`consented`); no consent = not pooled (opt-in);
 * - your instance sees peers only if it has consented itself;
 * - below MIN_BENCHMARK_INSTANCES pooled instances no peer score and no percentile is shown;
 * - peers are "Peer 1", "Peer 2"; instance names never appear.
 */
export function buildBenchmark(records: AssuranceScoreRecord[], yourInstance: string | null, consented: ReadonlySet<string> = new Set()): Benchmark {
  const latest = new Map<string, AssuranceScoreRecord>();
  for (const r of records) {
    if (r.scoreVersion !== SCORE_VERSION || !r.live) continue;
    const prev = latest.get(r.instance);
    if (!prev || prev.takenAt < r.takenAt) latest.set(r.instance, r);
  }
  const youConsented = Boolean(yourInstance && consented.has(yourInstance));
  const mine = yourInstance ? latest.get(yourInstance) : undefined;
  const pool = Array.from(latest.values())
    .filter((r) => consented.has(r.instance))
    .sort((a, b) => (b.scores.overall ?? -1) - (a.scores.overall ?? -1));
  const youRow = (r: AssuranceScoreRecord): BenchmarkPeer => ({ label: 'Your instance', overall: r.scores.overall, takenAt: r.takenAt, isYou: true });
  const base = { scoreVersion: SCORE_VERSION, instances: pool.length, minPeers: MIN_BENCHMARK_INSTANCES, youConsented };
  if (!youConsented || pool.length < MIN_BENCHMARK_INSTANCES) {
    return {
      ...base,
      peers: mine ? [youRow(mine)] : [],
      percentile: null,
      hiddenReason: !youConsented ? 'no_consent' : 'cohort_too_small',
    };
  }
  let n = 0;
  const peers = pool.map((r) => (r.instance === yourInstance ? youRow(r) : { label: `Peer ${++n}`, overall: r.scores.overall, takenAt: r.takenAt, isYou: false }));
  let percentile: number | null = null;
  if (mine && mine.scores.overall !== null) {
    const scored = pool.filter((r) => r.scores.overall !== null);
    percentile = pct(scored.filter((r) => (r.scores.overall as number) <= (mine.scores.overall as number)).length, scored.length);
  }
  return { ...base, peers, percentile, hiddenReason: null };
}

/** Stable Idempotency-Key (8-80 of [A-Za-z0-9_-]) for one fix in one project, so a retried assign never duplicates. */
export function fixIdempotencyKey(projectId: string, fixKey: string): string {
  const src = `${projectId}|${fixKey}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 + c, 2246822519) >>> 0;
  }
  return `fix-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
