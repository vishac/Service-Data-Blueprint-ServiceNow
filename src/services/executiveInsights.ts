/**
 * Executive view of the CMDB: a few business questions, each answered only from loaded
 * ServiceNow data or from inputs the user typed in Value & ROI. No figure here is invented;
 * when the data to answer a question is missing, the answer says "unknown" and what is needed.
 */
import type {
  CiRelationship,
  ConfigurationItem,
  PdiConfig,
  PdiOperationalData,
} from '../types/csdm';
import type { ProjectValueCaseRecord } from '../types/enterprise';
import { computeValueCase } from '../components/value/ValueCaseView';
import {
  APP_CATEGORIES,
  SERVICE_CATEGORIES,
  SampleCoverage,
  buildAdjacency,
  hasText,
  isHighRiskChange,
  looksLikeDemo,
  openChanges,
  openIncidents,
  pct,
  sampledTables,
  scopeCis,
  walk,
} from './insightGraph';

export type OutcomeStatus = 'act' | 'watch' | 'ok' | 'unknown';
export type DrillTarget = 'operator' | 'governance' | 'topology' | 'value' | 'scenarios' | 'agent' | 'regulatory' | 'fixes' | 'benchmarks';

export interface OutcomeEvidenceRow {
  ciId?: string;
  name: string;
  detail: string;
}

export interface ExecutiveOutcome {
  id: 'service_risk' | 'impact_visibility' | 'accountability' | 'regulatory' | 'cost' | 'trend';
  question: string;
  answer: string;
  /** Big figure. null when the question cannot be answered from the data. */
  figure: string | null;
  status: OutcomeStatus;
  explanation: string;
  source: string;
  assumption?: string;
  evidence: OutcomeEvidenceRow[];
  drill: DrillTarget;
  drillLabel: string;
}

export interface ExecutiveDecision {
  id: string;
  decision: string;
  why: string;
  owner: string;
  drill: DrillTarget;
}

export interface DataTrust {
  level: 'reference' | 'demo_heavy' | 'sampled' | 'usable';
  live: boolean;
  totalCis: number;
  demoLikeCis: number;
  demoLikePercent: number | null;
  sampled: SampleCoverage[];
  message: string;
}

export interface TrendPoint {
  month: string; // YYYY-MM
  opened: number;
  p1p2: number;
}

export interface ExecutiveSummary {
  verdict: string;
  trust: DataTrust;
  outcomes: ExecutiveOutcome[];
  decisions: ExecutiveDecision[];
  trend: TrendPoint[];
  counts: { services: number; criticalServices: number; appsAndServices: number };
}

export interface ExecutiveInput {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  operationalData?: PdiOperationalData;
  pdiConfig?: PdiConfig;
  valueCase?: ProjectValueCaseRecord | null;
  valueCaseProjectName?: string;
  now?: Date;
}

const CRITICAL = new Set(['mission_critical', 'business_critical']);
const MAX_ROWS = 25;

function parseDate(v: string | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v.includes('T') ? v : v.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d;
}

function money(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${currency} ${Math.round(n).toLocaleString('en')}`;
  }
}

export function computeExecutiveSummary(input: ExecutiveInput): ExecutiveSummary {
  const { cis, relationships, operationalData, pdiConfig, valueCase } = input;
  const now = input.now ?? new Date();
  const scoped = scopeCis(cis, pdiConfig);
  const byId = new Map(scoped.map((c) => [c.id, c]));
  const adj = buildAdjacency(relationships);

  // ---------- Data trust ----------
  const demoLike = scoped.filter((c) => looksLikeDemo(c.name)).length;
  const demoPct = pct(demoLike, scoped.length);
  const sampled = sampledTables(pdiConfig, operationalData, relationships);
  const live = Boolean(pdiConfig?.connected && scoped.some((c) => c.id.startsWith('sn-') || c.dataSource === 'servicenow_pdi'));
  let level: DataTrust['level'] = 'usable';
  let message = 'Figures come from the connected ServiceNow instance.';
  if (!live) {
    level = 'reference';
    message =
      scoped.length === 0
        ? 'No ServiceNow instance is connected or scanned yet. Connect and scan a registered instance to compute live CMDB assurance.'
        : 'ServiceNow is not connected. These figures describe offline-imported data, not a live client instance.';
  } else if ((demoPct ?? 0) >= 10) {
    level = 'demo_heavy';
    message = `${demoPct}% of CIs have demo or test style names. This instance is a demo, so the figures show how the method works, not the state of a business.`;
  } else if (sampled.length) {
    level = 'sampled';
    message = 'Some tables were only partly loaded by the scan, so a few figures are samples (see below).';
  }
  const trust: DataTrust = { level, live, totalCis: scoped.length, demoLikeCis: demoLike, demoLikePercent: demoPct, sampled, message };

  // ---------- Population ----------
  const services = scoped.filter((c) => SERVICE_CATEGORIES.has(c.category));
  const appsAndServices = scoped.filter((c) => SERVICE_CATEGORIES.has(c.category) || APP_CATEGORIES.has(c.category));
  const criticalServices = appsAndServices.filter((c) => CRITICAL.has(c.criticality));

  const depsCache = new Map<string, Set<string>>();
  const depsOf = (id: string) => {
    if (!depsCache.has(id)) depsCache.set(id, walk(id, adj.down, 3000));
    return depsCache.get(id)!;
  };

  // ---------- 1. Service risk now ----------
  const incs = openIncidents(operationalData);
  const p12 = incs.filter((i) => i.isMajorIncident);
  const chgs = openChanges(operationalData);
  const riskRows: OutcomeEvidenceRow[] = [];
  const focus = criticalServices.length ? criticalServices : services;
  let atRisk = 0;
  for (const s of focus) {
    const ids = new Set([s.id, ...depsOf(s.id)]);
    const sInc = p12.filter((i) => (i.cmdbCiId && ids.has(i.cmdbCiId)) || (i.businessServiceId && ids.has(i.businessServiceId)));
    const sChg = chgs.filter((c) => c.cmdbCiId && ids.has(c.cmdbCiId) && isHighRiskChange(c));
    if (sInc.length || sChg.length) {
      atRisk++;
      riskRows.push({
        ciId: s.id,
        name: s.name,
        detail: [sInc.length ? `${sInc.length} open P1/P2 (${sInc.slice(0, 3).map((i) => i.number).join(', ')})` : '', sChg.length ? `${sChg.length} high-risk change(s)` : '']
          .filter(Boolean)
          .join(' · '),
      });
    }
  }
  const unlinkedP12 = p12.filter((i) => !i.cmdbCiId && !i.businessServiceId).length;
  const incidentsLoaded =
    (operationalData?.incidents?.length ?? 0) > 0 ||
    (pdiConfig?.ingestedTables ?? []).some((t) => t.name === 'incident' && t.status === 'synced');
  const serviceRisk: ExecutiveOutcome = {
    id: 'service_risk',
    question: 'Which of our important services are at risk right now?',
    figure: focus.length && incidentsLoaded ? `${atRisk} of ${focus.length}` : null,
    answer: !incidentsLoaded
      ? 'Unknown: no incident data is loaded, so current risk cannot be judged. Scan the incident and change_request tables.'
      : focus.length
      ? `${atRisk} ${criticalServices.length ? 'critical ' : ''}service(s) have an open P1/P2 incident or a high-risk change on them or on something they depend on.`
      : 'Unknown: no business services are modelled, so incidents cannot be tied to a business outcome.',
    status: !focus.length || !incidentsLoaded ? 'unknown' : atRisk > 0 ? 'act' : 'ok',
    explanation:
      `${p12.length} open P1/P2 incident(s) in total; ${unlinkedP12} of them name no CI or service, so their business impact is invisible.` +
      (criticalServices.length ? '' : ' No service has criticality set, so all business services were checked.'),
    source: 'incident (priority 1-2 or major_incident_state = accepted), change_request.risk, cmdb_rel_ci',
    evidence: riskRows.slice(0, MAX_ROWS),
    drill: 'operator',
    drillLabel: 'Open incidents and blast radius',
  };

  // ---------- 2. Can we predict outage impact? ----------
  const mapped: ConfigurationItem[] = [];
  const blind: ConfigurationItem[] = [];
  for (const s of appsAndServices) {
    const reachesInfra = Array.from(depsOf(s.id)).some((id) => (byId.get(id)?.tier ?? 0) >= 4);
    (reachesInfra ? mapped : blind).push(s);
  }
  const visPct = pct(mapped.length, appsAndServices.length);
  const impactVisibility: ExecutiveOutcome = {
    id: 'impact_visibility',
    question: 'If something breaks, can we say which services are hit?',
    figure: visPct === null ? null : `${visPct}%`,
    answer:
      visPct === null
        ? 'Unknown: no services or applications are in the CMDB.'
        : `${mapped.length} of ${appsAndServices.length} services and applications are mapped down to the infrastructure they run on. For the other ${blind.length}, an outage's business impact is a guess.`,
    status: visPct === null ? 'unknown' : visPct >= 80 ? 'ok' : visPct >= 50 ? 'watch' : 'act',
    explanation: 'A service counts as mapped when a chain of cmdb_rel_ci relationships reaches at least one infrastructure CI (tier 4 or lower).',
    source: 'cmdb_ci_service_business, service_offering, cmdb_ci_business_app, cmdb_ci_service_auto, cmdb_rel_ci',
    evidence: blind
      .sort((a, b) => Number(CRITICAL.has(b.criticality)) - Number(CRITICAL.has(a.criticality)) || a.tier - b.tier)
      .slice(0, MAX_ROWS)
      .map((c) => ({ ciId: c.id, name: c.name, detail: `${c.ciClass || c.category}${CRITICAL.has(c.criticality) ? ' · critical' : ''} · no path to infrastructure` })),
    drill: 'topology',
    drillLabel: 'Open topology map',
  };

  // ---------- 3. Accountability ----------
  const owned = appsAndServices.filter((c) => hasText(c.owner) && hasText(c.supportGroup));
  const ownPct = pct(owned.length, appsAndServices.length);
  const unowned = appsAndServices.filter((c) => !(hasText(c.owner) && hasText(c.supportGroup)));
  const accountability: ExecutiveOutcome = {
    id: 'accountability',
    question: 'Does every service have someone accountable for it?',
    figure: ownPct === null ? null : `${ownPct}%`,
    answer:
      ownPct === null
        ? 'Unknown: no services or applications are in the CMDB.'
        : `${owned.length} of ${appsAndServices.length} services and applications have both a named owner and a support group. ${unowned.length} do not.`,
    status: ownPct === null ? 'unknown' : ownPct >= 90 ? 'ok' : ownPct >= 70 ? 'watch' : 'act',
    explanation: 'Owner is owned_by; support group is support_group. Both are needed so an incident reaches a team and a decision reaches a person.',
    source: 'owned_by, support_group on service and application CIs',
    evidence: unowned
      .sort((a, b) => Number(CRITICAL.has(b.criticality)) - Number(CRITICAL.has(a.criticality)) || a.tier - b.tier)
      .slice(0, MAX_ROWS)
      .map((c) => ({ ciId: c.id, name: c.name, detail: [!hasText(c.owner) ? 'no owner' : '', !hasText(c.supportGroup) ? 'no support group' : ''].filter(Boolean).join(', ') })),
    drill: 'governance',
    drillLabel: 'Open ownership fixes',
  };

  // ---------- 4. Regulatory readiness (DORA-style ICT asset evidence) ----------
  let regulatory: ExecutiveOutcome;
  if (!criticalServices.length) {
    regulatory = {
      id: 'regulatory',
      question: 'Could we evidence our critical services to a regulator today?',
      figure: null,
      answer: 'Unknown: no service or application has criticality set, so the app cannot tell which services are in regulatory scope.',
      status: 'unknown',
      explanation:
        'DORA Art. 8 asks firms to identify and document ICT-supported business functions and the assets they depend on. The client must say which services support critical or important functions; the CMDB then shows whether each one is evidenced.',
      source: 'busines_criticality (ServiceNow field spelling) on services; client regulatory scope (input needed)',
      assumption: 'Scope rule used: services and applications with criticality "mission critical" or "business critical".',
      evidence: [],
      drill: 'scenarios',
      drillLabel: 'Run the DORA scenario',
    };
  } else {
    const rows: OutcomeEvidenceRow[] = [];
    let ready = 0;
    for (const s of criticalServices) {
      const deps = Array.from(depsOf(s.id)).map((id) => byId.get(id)).filter(Boolean) as ConfigurationItem[];
      const infra = deps.filter((d) => d.tier >= 4);
      const gaps: string[] = [];
      if (!hasText(s.owner)) gaps.push('no owner');
      if (!hasText(s.supportGroup)) gaps.push('no support group');
      if (!infra.length) gaps.push('no mapped infrastructure');
      const undiscovered = infra.filter((d) => !hasText(d.discoverySource)).length;
      if (undiscovered) gaps.push(`${undiscovered} infra CI(s) not discovered`);
      const unownedDeps = deps.filter((d) => !hasText(d.owner)).length;
      if (unownedDeps) gaps.push(`${unownedDeps} dependency CI(s) with no owner`);
      if (!gaps.length) ready++;
      else rows.push({ ciId: s.id, name: s.name, detail: gaps.join(', ') });
    }
    const regPct = pct(ready, criticalServices.length)!;
    regulatory = {
      id: 'regulatory',
      question: 'Could we evidence our critical services to a regulator today?',
      figure: `${ready} of ${criticalServices.length}`,
      answer: `${ready} critical service(s) have an owner, a support group, mapped infrastructure and discovered, owned dependencies. ${criticalServices.length - ready} have at least one gap an auditor would find.`,
      status: regPct >= 90 ? 'ok' : regPct >= 60 ? 'watch' : 'act',
      explanation:
        'Checks the evidence DORA Art. 8 expects for ICT-supported business functions: identified, documented, with their supporting ICT assets and dependencies. It does not check contracts, testing or third-party registers, which are outside the CMDB.',
      source: 'criticality, owned_by, support_group, discovery_source, cmdb_rel_ci',
      assumption: 'Regulatory scope is assumed to be every service or application with criticality "mission critical" or "business critical". Replace with the client\'s list of critical or important functions.',
      evidence: rows.slice(0, MAX_ROWS),
      drill: 'scenarios',
      drillLabel: 'Run the DORA scenario',
    };
  }

  // ---------- 5. Cost of poor data ----------
  let cost: ExecutiveOutcome;
  if (valueCase) {
    const r = computeValueCase(valueCase.inputs);
    const rawCur = valueCase.inputs.currency as string | undefined;
    const cur = rawCur === 'GBP' || rawCur === 'INR' ? rawCur : 'EUR';
    cost = {
      id: 'cost',
      question: 'What is poor CMDB data costing us each year?',
      figure: r.recurringAnnual > 0 ? money(r.recurringAnnual, cur) : null,
      answer:
        r.recurringAnnual > 0
          ? `About ${money(r.recurringAnnual, cur)} a year that better data could recover: ${money(r.remediationAnnual, cur)} of manual clean-up and ${money(r.triageAnnual, cur)} of slower incident triage.`
          : 'Your saved inputs give no recurring saving. Check the Value & ROI figures.',
      status: r.recurringAnnual > 0 ? 'watch' : 'unknown',
      explanation: `Three-year net ${money(r.threeYearNet, cur)}${r.paybackMonths !== null ? `, payback in about ${Math.ceil(r.paybackMonths)} month(s)` : ', no payback reached'}.`,
      source: `Value & ROI inputs${input.valueCaseProjectName ? ` saved for ${input.valueCaseProjectName}` : ''}`,
      assumption: 'Every amount here comes from the rates, hours and percentages typed in Value & ROI. They are assumptions until the client confirms them.',
      evidence: [],
      drill: 'value',
      drillLabel: 'Open Value & ROI inputs',
    };
  } else {
    cost = {
      id: 'cost',
      question: 'What is poor CMDB data costing us each year?',
      figure: null,
      answer: 'Unknown: the app does not invent money figures. Enter labour rate, clean-up hours and incident volumes in Value & ROI for a project.',
      status: 'unknown',
      explanation: 'ServiceNow holds no cost or revenue per service by default, so this needs client input.',
      source: 'Value & ROI inputs (none saved for the selected project)',
      evidence: [],
      drill: 'value',
      drillLabel: 'Enter cost inputs',
    };
  }

  // ---------- 6. Trend ----------
  const months: TrendPoint[] = [];
  for (let k = 5; k >= 0; k--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1));
    months.push({ month: d.toISOString().slice(0, 7), opened: 0, p1p2: 0 });
  }
  const monthIdx = new Map(months.map((m, i) => [m.month, i]));
  let dated = 0;
  for (const i of operationalData?.incidents ?? []) {
    const d = parseDate(i.openedAt);
    if (!d) continue;
    dated++;
    const idx = monthIdx.get(d.toISOString().slice(0, 7));
    if (idx === undefined) continue;
    months[idx].opened++;
    if (i.isMajorIncident) months[idx].p1p2++;
  }
  const inWindow = months.reduce((n, m) => n + m.opened, 0);
  const first = months.slice(0, 3).reduce((n, m) => n + m.p1p2, 0);
  const last = months.slice(3).reduce((n, m) => n + m.p1p2, 0);
  const incSample = sampled.find((s) => s.table === 'incident');
  const trend: ExecutiveOutcome = {
    id: 'trend',
    question: 'Are things getting better or worse?',
    figure: inWindow ? `${last >= first ? '+' : ''}${last - first}` : null,
    answer: inWindow
      ? `P1/P2 incidents opened in the last 3 months: ${last}, against ${first} in the 3 months before.`
      : 'Unknown: no incidents with an opened date fall in the last six months of loaded data.',
    status: !inWindow ? 'unknown' : last > first ? 'act' : last < first ? 'ok' : 'watch',
    explanation:
      'This is incident volume. The CMDB quality trend is on Benchmarks & Trend, from the score record saved after every scan.' +
      (incSample ? ` Only ${incSample.loaded} of ${incSample.total} incidents were loaded, so this is a sample.` : ''),
    source: `incident.opened_at (${dated} dated rows loaded)`,
    evidence: [],
    drill: 'operator',
    drillLabel: 'Open operator detail',
  };

  const outcomes = [serviceRisk, impactVisibility, accountability, regulatory, cost, trend];

  // ---------- Decisions ----------
  const decisions: ExecutiveDecision[] = [];
  if (trust.level === 'demo_heavy' || trust.level === 'reference') {
    decisions.push({
      id: 'trust',
      decision: 'Do not take these figures to a board yet.',
      why: trust.message,
      owner: 'Engagement lead',
      drill: 'operator',
    });
  }
  if (atRisk > 0) {
    decisions.push({
      id: 'risk',
      decision: `Decide whether to freeze changes on ${atRisk} service(s) with open P1/P2 incidents or high-risk changes.`,
      why: `${riskRows.slice(0, 3).map((r) => r.name).join(', ')}${riskRows.length > 3 ? ' and others' : ''}.`,
      owner: 'CIO / Head of Operations',
      drill: 'operator',
    });
  }
  if (unowned.length) {
    decisions.push({
      id: 'owners',
      decision: `Mandate named owners for ${unowned.length} service(s) and application(s) with no accountable owner or support group.`,
      why: 'Without an owner, nobody can accept risk, approve change or answer an auditor for these services.',
      owner: 'COO / CIO',
      drill: 'governance',
    });
  }
  if (blind.length && appsAndServices.length) {
    decisions.push({
      id: 'mapping',
      decision: `Fund service mapping for the ${blind.length} service(s) whose infrastructure is not mapped, critical ones first.`,
      why: 'Today an outage on their infrastructure cannot be traced to business impact.',
      owner: 'CIO',
      drill: 'topology',
    });
  }
  if (!criticalServices.length) {
    decisions.push({
      id: 'scope',
      decision: 'Confirm which services support critical or important functions.',
      why: 'No service has criticality set, so regulatory readiness cannot be measured. This is a business decision, not a data fix.',
      owner: 'CRO / Compliance',
      drill: 'scenarios',
    });
  }
  if (!valueCase) {
    decisions.push({
      id: 'cost',
      decision: 'Agree the cost assumptions (labour rate, clean-up hours, incident volume) so the cost of poor data can be stated.',
      why: 'The app shows no money figure without them.',
      owner: 'CFO / Engagement lead',
      drill: 'value',
    });
  }

  const actCount = outcomes.filter((o) => o.status === 'act').length;
  const unknownCount = outcomes.filter((o) => o.status === 'unknown').length;
  const verdict =
    trust.level === 'reference'
      ? scoped.length === 0
        ? 'No ServiceNow data loaded yet. Connect and scan a registered instance to evaluate all six executive questions.'
        : 'Not connected to a live client instance: figures below reflect offline-imported records only.'
      : `${actCount} of ${outcomes.length} questions need action and ${unknownCount} cannot be answered from the data yet.` +
        (trust.level === 'demo_heavy' ? ' The instance is mostly demo data.' : '');

  return {
    verdict,
    trust,
    outcomes,
    decisions: decisions.slice(0, 5),
    trend: months,
    counts: { services: services.length, criticalServices: criticalServices.length, appsAndServices: appsAndServices.length },
  };
}
