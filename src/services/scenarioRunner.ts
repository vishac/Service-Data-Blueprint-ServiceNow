/**
 * Scenario runner: turns a saved customer scenario into a read-only analysis over the CMDB,
 * ITSM and ITOM data the app has already loaded (from the PDI scan or the offline ingest).
 *
 * It never calls ServiceNow and never writes anything: the result lives in the browser and is
 * gone when the page closes. Scenarios whose question cannot be answered from loaded data are
 * reported as "not runnable", with the data that would be needed.
 */
import type {
  CiRelationship,
  ConfigurationItem,
  DeDuplicationTask,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm';
import type { CustomerScenarioRecord } from '../types/enterprise';
import { computeRealSpofsFromGraph } from './cmdbMetrics';
import {
  SERVICE_CATEGORIES,
  APP_CATEGORIES,
  buildAdjacency,
  hasText,
  isHighRiskChange,
  isOpenState,
  looksLikeDemo,
  openChanges,
  openIncidents,
  sampledTables,
  scopeCis,
  walk,
} from './insightGraph';

export type ScenarioKind =
  | 'blast_radius'
  | 'change_collision'
  | 'ownership_evidence'
  | 'spof'
  | 'data_quality'
  | 'license_compliance'
  | 'not_runnable';

export const SCENARIO_KIND_LABELS: Record<ScenarioKind, string> = {
  blast_radius: 'Outage impact (blast radius)',
  change_collision: 'Change collision check',
  ownership_evidence: 'Ownership & audit evidence',
  spof: 'Single points of failure',
  data_quality: 'Data quality (orphans, stale, duplicates)',
  license_compliance: 'Software licence compliance',
  not_runnable: 'Not runnable from loaded data',
};

/** Kinds that need a target service; the others can also run across the whole CMDB scope. */
export const KIND_NEEDS_TARGET: Record<ScenarioKind, boolean> = {
  blast_radius: true,
  change_collision: false,
  ownership_evidence: false,
  spof: false,
  data_quality: false,
  license_compliance: false,
  not_runnable: false,
};

interface KindRule {
  kind: ScenarioKind;
  test: RegExp;
}

// Order matters: the first match wins.
const RULES: KindRule[] = [
  { kind: 'not_runnable', test: /\b(ai|aiops|model governance|spm|plugin|alert storm|deflection|transitional governance)\b/i },
  { kind: 'spof', test: /\bspof\b|single point/i },
  { kind: 'change_collision', test: /\bchange\b|patch|freeze|\bcab\b/i },
  { kind: 'blast_radius', test: /blast radius|outage|cascade|continuity|footprint|exposure/i },
  { kind: 'ownership_evidence', test: /dora|nis2|hipaa|owner|accountab|audit|cost-center|finops|attribution/i },
  { kind: 'data_quality', test: /de-?dup|duplicate|reconcil|serial/i },
  { kind: 'license_compliance', test: /licen[cs]e|\bsam\b/i },
];

const NOT_RUNNABLE_REASONS: [RegExp, string][] = [
  [/\bai\b|model governance/i, 'AI system and AI model tables (for example cmdb_ci_appl_ai_application) are not part of the loaded data, so model ownership cannot be checked.'],
  [/aiops|deflection/i, 'Needs incident-to-knowledge attach history and deflection data, which the scan does not load.'],
  [/alert storm/i, 'Needs raw em_event history and alert correlation rules; only a sample of em_alert rows is loaded.'],
  [/spm|plugin/i, 'Needs SPM / Goal Framework tables (sn_gf_goal, business capability) and plugin state; this is a configuration review, not a data query.'],
  [/transitional governance/i, 'This is an advisory and workshop activity. There is no data question to compute.'],
];

export function inferScenarioKind(s: Pick<CustomerScenarioRecord, 'title' | 'description' | 'linkedTables'>): ScenarioKind {
  // The title states the question; the description only breaks ties.
  for (const text of [s.title, s.description]) {
    for (const r of RULES) if (r.test.test(text || '')) return r.kind;
  }
  if ((s.linkedTables ?? []).some((t) => t === 'cmdb_ci_service_business' || t === 'cmdb_rel_ci')) return 'blast_radius';
  return 'not_runnable';
}

export interface ScenarioEvidence {
  ref: string;
  text: string;
  ciId?: string;
}

export interface ScenarioRunResult {
  scenarioId: string;
  kind: ScenarioKind;
  ranAt: string;
  target: { id: string; name: string; matchedBy: 'name' | 'chosen' | 'scope' } | null;
  verdict: 'act' | 'watch' | 'ok' | 'needs_target' | 'not_runnable';
  headline: string;
  metrics: { label: string; value: string }[];
  evidence: ScenarioEvidence[];
  actions: string[];
  limits: string[];
}

export interface ScenarioRunInput {
  scenario: CustomerScenarioRecord;
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  pdiConfig?: PdiConfig;
  dedupTasks?: DeDuplicationTask[];
  /** CI id chosen by the user, or 'scope' to run across every CI in scope. */
  targetOverride?: string;
  now?: Date;
}

const MAX_EVIDENCE = 15;

export function findTargetCi(name: string, cis: ConfigurationItem[]): ConfigurationItem | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const tiered = [...cis].sort((a, b) => a.tier - b.tier);
  return (
    tiered.find((c) => c.name.toLowerCase() === n) ||
    tiered.find((c) => c.tier <= 3 && c.name.toLowerCase().includes(n)) ||
    null
  );
}

/** Services, applications and technical services a user can run a scenario against. */
export function targetCandidates(cis: ConfigurationItem[], pdiConfig?: PdiConfig, limit = 300) {
  return scopeCis(cis, pdiConfig)
    .filter((c) => c.tier <= 3)
    .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export function runScenario(input: ScenarioRunInput): ScenarioRunResult {
  const { scenario, cis, relationships, operationalData, pdiConfig, dedupTasks = [], targetOverride } = input;
  const kind = inferScenarioKind(scenario);
  const ranAt = (input.now ?? new Date()).toISOString();
  const base = { scenarioId: scenario.id, kind, ranAt };
  const scoped = scopeCis(cis, pdiConfig);
  const byId = new Map(scoped.map((c) => [c.id, c]));

  const limits: string[] = [];
  for (const s of sampledTables(pdiConfig, operationalData, relationships)) {
    limits.push(`${s.label}: only ${s.loaded} of ${s.total} rows were loaded by the scan, so counts below are a sample.`);
  }
  if (!pdiConfig?.connected) limits.push('ServiceNow is not connected: this ran on reference or offline-imported data, not a live client instance.');
  if (!(operationalData?.incidents?.length) && !(operationalData?.changes?.length)) {
    limits.push('No incident or change data is loaded. Zero incidents or changes here means "not loaded", not "none open".');
  }

  if (kind === 'not_runnable') {
    const text = scenario.title;
    const reason = NOT_RUNNABLE_REASONS.find(([re]) => re.test(text))?.[1] ??
      'No analysis in the app answers this question yet.';
    return {
      ...base,
      target: null,
      verdict: 'not_runnable',
      headline: 'This scenario is a description only. The app cannot compute an answer from the data it loads.',
      metrics: [],
      evidence: [],
      actions: [reason, 'Treat it as a workshop or manual review item, or ask for an analysis to be built for it.'],
      limits,
    };
  }

  // Resolve the target.
  let target: ConfigurationItem | null = null;
  let matchedBy: 'name' | 'chosen' | 'scope' = 'name';
  if (targetOverride && targetOverride !== 'scope') {
    target = byId.get(targetOverride) ?? null;
    matchedBy = 'chosen';
  } else if (!targetOverride) {
    target = findTargetCi(scenario.primaryServiceName, scoped);
  }
  const runOnScope = targetOverride === 'scope' && !KIND_NEEDS_TARGET[kind];

  if (!target && !runOnScope) {
    return {
      ...base,
      target: null,
      verdict: 'needs_target',
      headline: `"${scenario.primaryServiceName || 'The primary service'}" is not in the loaded CMDB. Pick the service to run against${KIND_NEEDS_TARGET[kind] ? '' : ', or run across the whole CMDB'}.`,
      metrics: [],
      evidence: [],
      actions: [
        'If this service really exists at the client, its absence from the CMDB is itself the first finding: the service is not modelled, so nobody can predict the impact of its outage.',
      ],
      limits,
    };
  }

  const adj = buildAdjacency(relationships);
  let scopeIds: Set<string>;
  if (target) {
    const deps = walk(target.id, adj.down);
    const dependents = walk(target.id, adj.up);
    scopeIds = new Set([target.id, ...deps, ...dependents]);
  } else {
    scopeIds = new Set(scoped.map((c) => c.id));
  }
  const scopeList = Array.from(scopeIds).map((id) => byId.get(id)).filter(Boolean) as ConfigurationItem[];
  const tgt = target ? { id: target.id, name: target.name, matchedBy } : { id: 'scope', name: `All ${scoped.length} CIs in scope`, matchedBy: 'scope' as const };

  const demoInScope = scopeList.filter((c) => looksLikeDemo(c.name)).length;
  if (demoInScope > 0 && scopeList.length > 0 && demoInScope / scopeList.length >= 0.2) {
    limits.push(`${demoInScope} of ${scopeList.length} CIs in scope have demo or test style names. Results describe the demo data, not a real estate.`);
  }

  switch (kind) {
    case 'blast_radius':
      return { ...base, target: tgt, limits, ...blastRadius(target!, adj, byId, scopeIds, operationalData) };
    case 'change_collision':
      return { ...base, target: tgt, limits, ...changeCollision(scopeIds, byId, operationalData) };
    case 'ownership_evidence':
      return { ...base, target: tgt, limits, ...ownershipEvidence(target, adj, scopeList, byId) };
    case 'spof':
      return { ...base, target: tgt, limits, ...spof(scoped, relationships, scopeIds) };
    case 'data_quality':
      return { ...base, target: tgt, limits, ...dataQuality(scopeList, relationships, dedupTasks) };
    case 'license_compliance':
      return { ...base, target: tgt, limits, ...licenseCompliance(operationalData, pdiConfig) };
    default:
      throw new Error(`unhandled scenario kind ${kind}`);
  }
}

type Body = Pick<ScenarioRunResult, 'verdict' | 'headline' | 'metrics' | 'evidence' | 'actions'>;

function blastRadius(
  target: ConfigurationItem,
  adj: ReturnType<typeof buildAdjacency>,
  byId: Map<string, ConfigurationItem>,
  scopeIds: Set<string>,
  data?: PdiOperationalData,
): Body {
  const dependents = Array.from(walk(target.id, adj.up)).map((id) => byId.get(id)).filter(Boolean) as ConfigurationItem[];
  const deps = Array.from(walk(target.id, adj.down)).map((id) => byId.get(id)).filter(Boolean) as ConfigurationItem[];
  // The impact path is everything the target depends on plus everything that depends on it
  // (same scope as the server blast-radius route): a failure anywhere in it reaches the target's services.
  const path = [target, ...dependents, ...deps];
  const services = path.filter((c) => SERVICE_CATEGORIES.has(c.category));
  const apps = path.filter((c) => APP_CATEGORIES.has(c.category));
  const infra = deps.filter((c) => c.tier >= 4);
  const inc = openIncidents(data).filter((i) => (i.cmdbCiId && scopeIds.has(i.cmdbCiId)) || (i.businessServiceId && scopeIds.has(i.businessServiceId)));
  const p12 = inc.filter((i) => i.isMajorIncident);
  const chg = openChanges(data).filter((c) => c.cmdbCiId && scopeIds.has(c.cmdbCiId));
  const prb = (data?.problems ?? []).filter((p) => isOpenState(p.state) && p.cmdbCiId && scopeIds.has(p.cmdbCiId));
  const names = new Set([target, ...dependents, ...deps].map((c) => c.name.toLowerCase()));
  const subs = (data?.subscribers ?? []).filter(
    (s) => (s.serviceId && scopeIds.has(s.serviceId)) || (s.offeringId && scopeIds.has(s.offeringId)) ||
      (s.serviceName && names.has(s.serviceName.toLowerCase())) || (s.offeringName && names.has(s.offeringName.toLowerCase())),
  );
  const users = subs.reduce((n, s) => n + Math.max(1, s.userCountEstimate || 1), 0);
  const locations = new Set(subs.map((s) => s.locationName).filter(Boolean));

  const evidence: ScenarioEvidence[] = [
    ...p12.map((i) => ({ ref: i.number, text: `Open ${i.priority} incident: ${i.shortDescription} (${i.state})`, ciId: i.cmdbCiId })),
    ...chg.map((c) => ({ ref: c.number, text: `Open change, risk ${c.risk}: ${c.shortDescription}`, ciId: c.cmdbCiId })),
    ...services.map((s) => ({ ref: s.ciClass || s.category, text: `Business service in the impact path: ${s.name}`, ciId: s.id })),
    ...infra.slice(0, 5).map((d) => ({ ref: d.ciClass || d.category, text: `Depends on infrastructure: ${d.name}`, ciId: d.id })),
  ].slice(0, MAX_EVIDENCE);

  const noMap = dependents.length === 0 && deps.length === 0;
  const actions: string[] = [];
  if (noMap) actions.push(`Map ${target.name} to its applications and infrastructure. With no relationships, the impact of an outage cannot be predicted.`);
  if (p12.length) actions.push(`Confirm a single incident owner for the ${p12.length} open P1/P2 incident(s) and brief the business owner of ${target.name}.`);
  if (chg.length) actions.push(`Hold or re-assess the ${chg.length} open change(s) in this impact path until open incidents are resolved.`);
  if (!hasText(target.owner)) actions.push(`Name an accountable owner for ${target.name}; today it has none.`);
  if (!actions.length) actions.push('No action needed now. Re-run after the next scan.');

  return {
    verdict: noMap || p12.length ? 'act' : chg.length || inc.length ? 'watch' : 'ok',
    headline: noMap
      ? `${target.name} has no mapped dependencies, so the impact of its outage cannot be predicted.`
      : `The impact path of ${target.name} covers ${services.length} business service(s), ${apps.length} application(s) and ${infra.length} infrastructure CI(s)` +
        `${users ? `, with about ${users} subscribed users` : ''}. ${p12.length} P1/P2 incident(s) are open in that path now.`,
    metrics: [
      { label: 'Business services in path', value: String(services.length) },
      { label: 'Applications in path', value: String(apps.length) },
      { label: 'Infrastructure it depends on', value: String(infra.length) },
      { label: 'Open P1/P2 incidents', value: String(p12.length) },
      { label: 'Open changes in path', value: String(chg.length) },
      { label: 'Open problems in path', value: String(prb.length) },
      { label: 'Subscribed users (estimate)', value: users ? String(users) : 'none recorded' },
      { label: 'Locations', value: String(locations.size) },
    ],
    evidence,
    actions,
  };
}

function changeCollision(scopeIds: Set<string>, byId: Map<string, ConfigurationItem>, data?: PdiOperationalData): Body {
  const chg = openChanges(data).filter((c) => c.cmdbCiId && scopeIds.has(c.cmdbCiId));
  const unlinked = openChanges(data).filter((c) => !c.cmdbCiId).length;
  const incByCi = new Map<string, string[]>();
  for (const i of openIncidents(data)) if (i.cmdbCiId) incByCi.set(i.cmdbCiId, [...(incByCi.get(i.cmdbCiId) ?? []), i.number]);
  const prbByCi = new Map<string, string[]>();
  for (const p of data?.problems ?? []) if (isOpenState(p.state) && p.cmdbCiId) prbByCi.set(p.cmdbCiId, [...(prbByCi.get(p.cmdbCiId) ?? []), p.number + (p.knownError ? ' (known error)' : '')]);

  const collisions = chg.filter((c) => incByCi.has(c.cmdbCiId!) || prbByCi.has(c.cmdbCiId!));
  const highRisk = chg.filter(isHighRiskChange);
  const evidence = collisions.map((c) => ({
    ref: c.number,
    text: `${c.shortDescription} on ${byId.get(c.cmdbCiId!)?.name ?? c.cmdbCiName ?? c.cmdbCiId}; open on the same CI: ${[...(incByCi.get(c.cmdbCiId!) ?? []), ...(prbByCi.get(c.cmdbCiId!) ?? [])].join(', ')}`,
    ciId: c.cmdbCiId,
  }));
  for (const c of highRisk) if (!collisions.includes(c)) evidence.push({ ref: c.number, text: `High-risk change: ${c.shortDescription} (risk ${c.risk})`, ciId: c.cmdbCiId });

  const actions: string[] = [];
  if (collisions.length) actions.push(`Send the ${collisions.length} colliding change(s) back to CAB: each touches a CI with an open incident or problem.`);
  if (highRisk.length) actions.push(`Check that the ${highRisk.length} high-risk change(s) have a tested rollback plan.`);
  if (unlinked) actions.push(`${unlinked} open change(s) have no CI at all, so no collision check is possible for them. Make the CI mandatory on change.`);
  if (!actions.length) actions.push('No collisions found in the loaded data.');
  return {
    verdict: collisions.length ? 'act' : highRisk.length || unlinked ? 'watch' : 'ok',
    headline: `${collisions.length} open change(s) collide with an open incident or problem on the same CI; ${highRisk.length} are high risk; ${unlinked} have no CI and cannot be checked.`,
    metrics: [
      { label: 'Open changes in scope', value: String(chg.length) },
      { label: 'Collisions', value: String(collisions.length) },
      { label: 'High-risk changes', value: String(highRisk.length) },
      { label: 'Open changes with no CI', value: String(unlinked) },
    ],
    evidence: evidence.slice(0, MAX_EVIDENCE),
    actions,
  };
}

function ownershipEvidence(
  target: ConfigurationItem | null,
  adj: ReturnType<typeof buildAdjacency>,
  scopeList: ConfigurationItem[],
  byId: Map<string, ConfigurationItem>,
): Body {
  // For a service, evidence covers the service and what it depends on (not who depends on it).
  const list = target
    ? [target, ...(Array.from(walk(target.id, adj.down)).map((id) => byId.get(id)).filter(Boolean) as ConfigurationItem[])]
    : scopeList;
  const noOwner = list.filter((c) => !hasText(c.owner));
  const noGroup = list.filter((c) => !hasText(c.supportGroup));
  const noCost = list.filter((c) => !hasText(c.costCenter));
  const infra = list.filter((c) => c.tier >= 4);
  const notDiscovered = infra.filter((c) => !hasText(c.discoverySource));
  const noCrit = list.filter((c) => c.criticality === 'unspecified');
  const fullyEvidenced = list.filter((c) => hasText(c.owner) && hasText(c.supportGroup) && c.criticality !== 'unspecified').length;

  const evidence = noOwner
    .sort((a, b) => a.tier - b.tier)
    .slice(0, MAX_EVIDENCE)
    .map((c) => ({ ref: c.ciClass || c.category, text: `${c.name}: no owner${hasText(c.supportGroup) ? '' : ', no support group'}`, ciId: c.id }));

  const pctOk = list.length ? Math.round((fullyEvidenced / list.length) * 100) : 0;
  const actions: string[] = [];
  if (noOwner.length) actions.push(`Assign an accountable owner to ${noOwner.length} CI(s), starting with services and applications.`);
  if (noGroup.length) actions.push(`Assign a support group to ${noGroup.length} CI(s) so incidents route to a team.`);
  if (notDiscovered.length) actions.push(`${notDiscovered.length} infrastructure CI(s) have no discovery source: they were entered by hand and an auditor will ask how they are kept current.`);
  if (noCrit.length) actions.push(`Set criticality on ${noCrit.length} CI(s); without it you cannot show which assets support critical functions.`);
  if (!actions.length) actions.push('Ownership evidence is complete for this scope.');
  return {
    verdict: noOwner.length || noGroup.length ? 'act' : notDiscovered.length || noCrit.length ? 'watch' : 'ok',
    headline: `${pctOk}% of the ${list.length} CIs${target ? ` behind ${target.name}` : ''} have an owner, a support group and a criticality. ${noOwner.length} have no owner at all.`,
    metrics: [
      { label: 'CIs checked', value: String(list.length) },
      { label: 'Fully evidenced', value: `${fullyEvidenced} (${pctOk}%)` },
      { label: 'No owner', value: String(noOwner.length) },
      { label: 'No support group', value: String(noGroup.length) },
      { label: 'No cost centre', value: String(noCost.length) },
      { label: 'Infra not discovered', value: `${notDiscovered.length} of ${infra.length}` },
      { label: 'Criticality not set', value: String(noCrit.length) },
    ],
    evidence,
    actions,
  };
}

function spof(scoped: ConfigurationItem[], relationships: CiRelationship[], scopeIds: Set<string>): Body {
  const items = computeRealSpofsFromGraph(scoped, relationships, scopeIds);
  return {
    verdict: items.some((i) => i.severity === 'critical') ? 'act' : items.length ? 'watch' : 'ok',
    headline: items.length
      ? `${items.length} shared component(s) have several dependents. The largest, ${items[0].affectedResourceName}, carries ${items[0].dependentCount} dependent CI(s) and ${items[0].businessServicesImpacted} top-tier service(s).`
      : 'No shared component with two or more dependents was found in the loaded relationships.',
    metrics: [
      { label: 'Candidates found', value: String(items.length) },
      { label: 'Critical', value: String(items.filter((i) => i.severity === 'critical').length) },
    ],
    evidence: items.map((i) => ({ ref: i.severity.toUpperCase(), text: i.description, ciId: i.affectedResourceId })),
    actions: items.length
      ? [...new Set(items.map((i) => i.recommendedAction))]
      : ['If you expected shared components, check that cmdb_rel_ci was fully loaded (see limits).'],
  };
}

function dataQuality(scopeList: ConfigurationItem[], relationships: CiRelationship[], dedupTasks: DeDuplicationTask[]): Body {
  const connected = new Set<string>();
  for (const r of relationships) {
    connected.add(r.sourceId);
    connected.add(r.targetId);
  }
  const orphans = scopeList.filter((c) => !connected.has(c.id));
  const stale = scopeList.filter((c) => (c.lastDiscoveredDaysAgo ?? 0) > 90);
  const nameCount = new Map<string, ConfigurationItem[]>();
  for (const c of scopeList) {
    const k = `${(c.ciClass || c.category).toLowerCase()}|${c.name.trim().toLowerCase()}`;
    nameCount.set(k, [...(nameCount.get(k) ?? []), c]);
  }
  const dupGroups = Array.from(nameCount.values()).filter((g) => g.length > 1);
  const openDedup = dedupTasks.filter((t) => t.state === 'open');
  const evidence: ScenarioEvidence[] = [
    ...dupGroups.slice(0, 8).map((g) => ({ ref: g[0].ciClass || g[0].category, text: `${g.length} CIs share the name "${g[0].name}"`, ciId: g[0].id })),
    ...orphans.filter((c) => c.tier <= 3).slice(0, 7).map((c) => ({ ref: c.ciClass || c.category, text: `${c.name} has no relationships`, ciId: c.id })),
  ];
  return {
    verdict: dupGroups.length || openDedup.length ? 'act' : orphans.length || stale.length ? 'watch' : 'ok',
    headline: `${orphans.length} of ${scopeList.length} CIs have no relationships, ${stale.length} were not seen for 90+ days and ${dupGroups.length} name group(s) look duplicated.`,
    metrics: [
      { label: 'CIs checked', value: String(scopeList.length) },
      { label: 'No relationships', value: String(orphans.length) },
      { label: 'Stale > 90 days', value: String(stale.length) },
      { label: 'Duplicate name groups', value: String(dupGroups.length) },
      { label: 'Open IRE de-dup tasks', value: String(openDedup.length) },
    ],
    evidence: evidence.slice(0, MAX_EVIDENCE),
    actions: [
      dupGroups.length ? 'Review duplicate groups in the IRE workbench and fix the identification rule that let them in, not just the records.' : '',
      openDedup.length ? `Work down the ${openDedup.length} open de-duplication task(s).` : '',
      orphans.length ? 'Orphan counts are inflated if the relationship table was only partly loaded; check limits before acting.' : '',
    ].filter(Boolean),
  };
}

function licenseCompliance(data?: PdiOperationalData, pdiConfig?: PdiConfig): Body {
  const scanned = (pdiConfig?.ingestedTables ?? []).some((t) => (t.name === 'alm_license' || t.name === 'cmdb_sam_sw_install') && t.status === 'synced');
  const lic = data?.licenses ?? [];
  if (!scanned && lic.length === 0) {
    return {
      verdict: 'not_runnable',
      headline: 'SAM tables were not loaded, so licence compliance cannot be checked.',
      metrics: [],
      evidence: [],
      actions: ['Run a PDI scan that includes alm_license and cmdb_sam_sw_install, or load them offline.'],
    };
  }
  const over = lic.filter((l) => l.purchasedRights > 0 && l.allocatedRights > l.purchasedRights);
  return {
    verdict: over.length ? 'act' : 'ok',
    headline: `${over.length} of ${lic.length} licence record(s) have more allocations than purchased rights.`,
    metrics: [
      { label: 'Licence records', value: String(lic.length) },
      { label: 'Over-allocated', value: String(over.length) },
      { label: 'Software installs loaded', value: String(data?.softwareInstalls?.length ?? 0) },
    ],
    evidence: over.slice(0, MAX_EVIDENCE).map((l) => ({ ref: 'alm_license', text: `${l.displayName || 'Licence'}: ${l.allocatedRights} allocated vs ${l.purchasedRights} purchased` })),
    actions: over.length ? ['Reconcile over-allocated entitlements before the next vendor true-up.'] : ['No over-allocation in the loaded licence records.'],
  };
}
