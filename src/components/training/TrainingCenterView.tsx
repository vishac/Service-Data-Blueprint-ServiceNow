import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  BookOpen,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FileText,
  Filter,
  GraduationCap,
  Plus,
  Scale,
  Search,
  Sparkles,
} from 'lucide-react';
import { WorkspaceSectionView } from '../../types/enterprise';
import type { LearningBestPracticeRecord } from '../../types/platform';
import { addLearningBestPractice, fetchLearningBestPractices } from '../../services/platformApi';
import { SERVICENOW_BRAZIL_AI_CAPABILITIES } from '../../services/brazilCapabilities';
import { ConfidenceBadge, MarkdownBlock, splitSections } from './miniMarkdown';

/**
 * Training & Learning Center:
 * 1. CSDM 4->5 Guide: Deep-dive sourced research, brutal topics and verified quotes.
 * 2. CSDM & CMDB Glossary: Standardized enterprise architecture and CMDB definitions.
 * 3. Standards & Frameworks: Authoritative industry standards (CSDM 5, ITIL 5/SIAM, DORA, ISO, NIST AI RMF, EU AI Act).
 * 4. Brazil & Continuous Learning Feed: ServiceNow Brazil Otto AI agents, SICT and verified release deltas with exact URLs.
 */
export const TRAINING_DOC_URL =
  '/assets/aistudio/CMDB_and_CSDM_4_5_Brutal_Topics__Unresolvables__and_AI_Opportunities_59783ab4.md';

export interface GlossaryItem {
  term: string;
  domain: string;
  definition: string;
  relatedTables?: string[];
  docUrl: string;
  docLabel: string;
}

export const CSDM_GLOSSARY: GlossaryItem[] = [
  {
    term: 'CSDM 5.0',
    domain: 'Framework',
    definition:
      'ServiceNow Common Service Data Model prescribing standard CMDB tables and relationships across the Foundation, Ideation & Strategy, Design & Planning, Build & Integration, Service Delivery and Service Consumption domains (plus Manage Portfolio). AI assets are modeled inside these domains, not as a separate domain.',
    relatedTables: ['cmdb_ci_service', 'cmdb_ci_business_app'],
    docUrl: 'https://www.servicenow.com/community/common-service-data-model/csdm-5-finally-get-the-csdm-5-white-paper-here/ta-p/3254967',
    docLabel: 'CSDM 5 White Paper & Guidance',
  },
  {
    term: 'Service Instance vs. Application Service',
    domain: 'CSDM 4 → 5 Drift',
    definition:
      'In CSDM 5, Service Instance is the new parent label over Application Service (cmdb_ci_service_auto / discovered), though underlying tables are unchanged, no Service Instance creation UI ships yet and new Service Instance types are excluded from Event Impact Analysis.',
    relatedTables: ['cmdb_ci_service_auto', 'cmdb_ci_service_discovered'],
    docUrl: 'https://www.servicenow.com/community/s/cgfwn76974/attachments/cgfwn76974/common-service-data-model-kb/744/3/CSDM%205%20w%20links.pdf',
    docLabel: 'CSDM 5 White Paper (PDF)',
  },
  {
    term: 'Technology Management Service',
    domain: 'CSDM 4 → 5 Drift',
    definition:
      'CSDM 5 label replacing Technical Service (cmdb_ci_service_technical) and Technical Service Offering; audit legacy records to separate true infrastructure platform services from app services and support groups.',
    relatedTables: ['cmdb_ci_service_technical', 'service_offering'],
    docUrl: 'https://www.servicenow.com/community/common-service-data-model-forum/csdm-v4-to-v5-what-s-changed-for-the-technical-and-business/m-p/3362390',
    docLabel: 'CSDM v4 to v5 Changes (Community)',
  },
  {
    term: 'Digital Product vs. Business Application',
    domain: 'CSDM 4 → 5 Drift',
    definition:
      'Business Application (cmdb_ci_business_app) & Application Owner shift semantically toward Digital Product & Digital Portfolio Owner while underlying table names remain unchanged.',
    relatedTables: ['cmdb_ci_business_app'],
    docUrl: 'https://www.servicenow.com/community/common-service-data-model-forum/what-happened-to-the-application-owner-in-csdm-5/m-p/3538556',
    docLabel: 'Application Owner in CSDM 5 (Community)',
  },
  {
    term: 'Consumes::Consumed by vs. Uses::Used by',
    domain: 'Paper vs. Product',
    definition:
      'CSDM 5 white paper documents Uses::Used by from Business Application to Application Service, whereas ServiceNow product EA/SPM still relies on Consumes::Consumed by unless updated on your release.',
    relatedTables: ['cmdb_rel_ci', 'cmdb_rel_type'],
    docUrl: 'https://www.servicenow.com/community/enterprise-architecture-forum/entity-relationship-type-changes-from-csdm-4-0-to-5-0/m-p/3325152',
    docLabel: 'Relationship Changes Forum (ServiceNow)',
  },
  {
    term: 'PI 2.0 & Life Cycle Stage / Status',
    domain: 'CSDM 5 Life Cycle',
    definition:
      'Replaces ~8 legacy status attributes (install_status, operational_status) with life_cycle_stage and life_cycle_stage_status. Ongoing sync stops after Xanadu and disabling PI 2.0 risks irreversible data loss.',
    relatedTables: ['life_cycle_stage', 'life_cycle_stage_status', 'life_cycle_mapping'],
    docUrl: 'https://www.servicenow.com/community/common-service-data-model-forum/bi-directional-updates-of-legacy-status-fields-and-new-life/m-p/2890700',
    docLabel: 'Bi-directional Life Cycle Forum',
  },
  {
    term: 'IRE (Identification & Reconciliation Engine)',
    domain: 'Governance',
    definition:
      'Centralized ServiceNow framework that uniquely identifies incoming CI payloads across multi-source feeds and resolves attribute conflicts via precedence and Data Refresh rules.',
    relatedTables: ['sys_object_source', 'reconcile_duplicate_task', 'cmdb_identifier'],
    docUrl: 'https://www.servicenow.com/community/itom-forum/decoding-ire-errors-a-practical-guide-to-cmdb-identification-amp/m-p/3585570',
    docLabel: 'Decoding IRE Errors (Community)',
  },
  {
    term: '3Cs CMDB Health vs. Use-Case Truth',
    domain: 'Operations',
    definition:
      'Completeness, Correctness and Compliance metrics must be paired with actual Incident/Change/KB CI association metrics to detect Watermelon Effects (green fields hiding inaccurate relationships or ghost ownership).',
    relatedTables: ['incident', 'change_request', 'problem'],
    docUrl: 'https://www.servicenow.com/community/itom-forum/what-is-cmdb-and-why-it-fails-in-many-organizations/m-p/3515213',
    docLabel: 'CMDB Failures & Practical Goals',
  },
  {
    term: 'SIAM (Service Integration & Management)',
    domain: 'Governance',
    definition:
      'Multi-provider governance discipline coordinating external vendors, discovery feeds and end-to-end SLA/XLA accountability.',
    relatedTables: ['core_company', 'sys_domain'],
    docUrl: 'https://www.servicenow.com/community/cmdb-forum/guide-lines-for-ire-configuration-for-multiple-data-source/m-p/3382601',
    docLabel: 'IRE for Multiple Data Sources',
  },
  {
    term: 'SBOM & AI Digital Asset (cmdb_ci_function_ai)',
    domain: 'CSDM 5.0 AI',
    definition:
      'Software Bill of Materials (sn_sbom_doc, sn_sbom_component) and governed AI assets tracked via cmdb_ci_function_ai (consumed), cmdb_ci_appl_ai_application (self-hosted) and the alm_ai_*_digital_asset asset tables. Prompts and datasets have digital assets and product models but no CI class.',
    relatedTables: ['cmdb_ci_function_ai', 'cmdb_ci_appl_ai_application', 'sn_sbom_doc'],
    docUrl: 'https://www.servicenow.com/community/cmdb-forum/best-practice-for-modeling-ai-assets-in-cmdb-when-ai-control/m-p/3572029',
    docLabel: 'Modeling AI Assets in CMDB',
  },
  {
    term: 'Zero Copy Connectors (ZCC)',
    domain: 'Release Delta',
    definition:
      'ServiceNow data fabric architecture for querying external enterprise data platforms (Snowflake, BigQuery, Redshift) via pushdown queries without creating raw duplicate rows in CMDB tables.',
    relatedTables: ['sys_dictionary', 'sn_getwell_csdm_score'],
    docUrl: 'https://www.servicenow.com/docs/r/integrate-applications/exploring-zcc.html',
    docLabel: 'Exploring Zero Copy Connectors (Docs)',
  },
  {
    term: 'ServiceNow Otto & SICT',
    domain: 'Release Delta',
    definition:
      'Native AI agents in Zurich/Brazil for CI summarization, natural language multi-table search, duplicate remediation and Super Intelligence Control Tower AI governance compliance.',
    relatedTables: ['cmdb_ci', 'reconcile_duplicate_task'],
    docUrl: 'https://www.servicenow.com/docs/r/zurich/release-notes/now-assist-cmdb-rn.html',
    docLabel: 'Now Assist for CMDB Notes (Docs)',
  },
];

export interface StandardItem {
  name: string;
  category: string;
  coverage: string;
  status: string;
  officialDocUrl: string;
  officialDocLabel: string;
  keyPrinciples: string[];
}

export const STANDARDS_LIST: StandardItem[] = [
  {
    name: 'ServiceNow CSDM 5.0',
    category: 'Data Architecture',
    coverage: 'Foundation, Ideation & Strategy, Design & Planning, Build & Integration, Service Delivery, Service Consumption',
    status: 'Active Standard',
    officialDocUrl: 'https://www.servicenow.com/community/s/cgfwn76974/attachments/cgfwn76974/common-service-data-model-kb/744/3/CSDM%205%20w%20links.pdf',
    officialDocLabel: 'Official CSDM 5.0 White Paper (PDF)',
    keyPrinciples: [
      'Prescribes standard CMDB table placement and domain boundaries',
      'Additive model introducing Service Instances, Product Models and AI digital assets',
      'Separates business conceptual services from deployed application infrastructure',
    ],
  },
  {
    name: 'ITIL (Version 5) & SIAM Governance',
    category: 'Service Management',
    coverage: 'Multi-provider reconciliation, change enablement, SLA/XLA service attribution',
    status: 'Active Standard',
    officialDocUrl: 'https://www.servicenow.com/community/cmdb-forum/guide-lines-for-ire-configuration-for-multiple-data-source/m-p/3382601',
    officialDocLabel: 'Multi-Source Service Integration Guidelines',
    keyPrinciples: [
      'End-to-end service lifecycle governance across multi-supplier ecosystem',
      'Retained organization accountability for configuration integrity',
      'Experience-level agreements (XLAs) tied to accurate CI attribution',
    ],
  },
  {
    name: 'DORA (EU Digital Operational Resilience Act)',
    category: 'Regulatory Compliance',
    coverage: 'ICT third-party dependency mapping, blast-radius testing and audit evidence packs',
    status: 'Mapped to Phase 4',
    officialDocUrl: 'https://www.servicenow.com/community/app-publisher-blog/top-ten-failed-certification-checks/ba-p/2477461',
    officialDocLabel: 'Resilience & Certification Best Practices',
    keyPrinciples: [
      'Comprehensive inventory of ICT third-party providers and subcontractors',
      'Automated blast radius traversal from critical business functions to infrastructure',
      'Immutable evidence audit trail for regulatory examinations',
    ],
  },
  {
    name: 'ISO/IEC 27001 & 22301',
    category: 'Security & Continuity',
    coverage: 'Configuration asset inventory, RBAC least-privilege controls and 2FA enforcement',
    status: 'Aligned (not certified)',
    officialDocUrl: 'https://www.servicenow.com/docs/r/api-reference/rest-api-explorer/inbound-REST-API-rate-limiting.html',
    officialDocLabel: 'Secure API & Access Reference',
    keyPrinciples: [
      'Accurate asset inventory as foundational security control (A.8.1.1)',
      'Role-based access control and segregation of duties',
      'Business impact analysis (BIA) powered by reliable CI dependencies',
    ],
  },
  {
    name: 'NIST AI RMF (Govern function)',
    category: 'AI Governance',
    coverage: 'Named human accountability owner on AI assets; AI output grounded on scanned data and reviewed by a human',
    status: 'Aligned (not certified)',
    officialDocUrl: 'https://www.servicenow.com/community/cmdb-blog/understanding-the-ai-inventory-data-model-in-servicenow-product/ba-p/3546771',
    officialDocLabel: 'AI Inventory Governance Architecture',
    keyPrinciples: [
      'No autonomous unverified AI changes; anti-"AI abdication" guardrails',
      'Explicit lineage from AI models and prompts to underlying compute CIs',
      'Calibrated confidence scoring with deterministic ground-truth validation',
    ],
  },
  {
    name: 'EU AI Act (Human Oversight & Governance)',
    category: 'AI Governance',
    coverage: 'Article 12 automated logging, Article 14 human oversight and High-Risk AI system inventory',
    status: 'Regulatory Mandate',
    officialDocUrl: 'https://www.servicenow.com/community/cmdb-forum/best-practice-for-modeling-ai-assets-in-cmdb-when-ai-control/m-p/3572029',
    officialDocLabel: 'High-Risk AI System Modeling Guide',
    keyPrinciples: [
      'Article 12: Continuous audit logs for operational traceability and evidence digest',
      'Article 14: Dual-expert consensus and human override before executing fixes',
      'Registration of foundation models, fine-tuned weights and training datasets',
    ],
  },
];

const CUSTOM_AI_VALUE_OPPORTUNITIES: { rank: number; title: string; topics: string; summary: string }[] = [
  {
    rank: 1,
    title: 'CSDM 4→5→6+ semantic classifier',
    topics: 'B4 · B5 · B6',
    summary: 'Classifies legacy Technical Services, Application Services and Business Applications into CSDM 5+ types with evidence and confidence.',
  },
  {
    rank: 2,
    title: 'Life cycle translator & PI 2.0 sync simulator',
    topics: 'B2 · U2',
    summary: 'Proposes Life Cycle Stage/Status per CI and predicts collisions before PI 2.0 or Brazil Life Cycle Sync is enabled.',
  },
  {
    rank: 3,
    title: 'Configuration impact scanner',
    topics: 'B7 · B3',
    summary: 'Finds scripts, flows, reports, ACLs and integrations reading changed labels, relationship types, or legacy status fields.',
  },
  {
    rank: 4,
    title: 'Source reliability & SGC precedence advisor',
    topics: 'A4 · U6',
    summary: 'Learns per-attribute source accuracy across SCCM/Intune/Discovery/Cloud and proposes reconciliation and refresh rules.',
  },
  {
    rank: 5,
    title: 'Ownership inference ("Who Touched It")',
    topics: 'A5 · U4',
    summary: 'Ranked owner suggestions from incident resolvers, change implementers, assets and tags. Suggests only; human approves.',
  },
  {
    rank: 6,
    title: 'Paper vs. product drift monitor',
    topics: 'B1 · U1',
    summary: 'Compares CSDM guidance against live instance sys_dictionary, relationship types and Brazil native Otto/SICT capabilities.',
  },
];

export type TrainingCenterTab = 'playbook' | 'glossary' | 'standards' | 'brazil_continuous';

interface TrainingCenterViewProps {
  onNavigateWorkspace?: (view: WorkspaceSectionView) => void;
  initialTab?: TrainingCenterTab;
  initialSectionId?: string;
}

export const TrainingCenterView: React.FC<TrainingCenterViewProps> = ({
  onNavigateWorkspace,
  initialTab = 'playbook',
  initialSectionId,
}) => {
  const [learningTab, setLearningTab] = useState<TrainingCenterTab>(initialTab);
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [glossaryDomain, setGlossaryDomain] = useState<string>('ALL');
  const [standardsCategory, setStandardsCategory] = useState<string>('ALL');
  const [activeId, setActiveId] = useState<string | null>(initialSectionId || null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Sync tab if initialTab prop changes
  useEffect(() => {
    if (initialTab) {
      setLearningTab(initialTab);
    }
  }, [initialTab]);

  const selectTrainingTab = (tab: TrainingCenterTab) => {
    setLearningTab(tab);
    if (!onNavigateWorkspace) return;
    if (tab === 'glossary') onNavigateWorkspace('glossary');
    else if (tab === 'standards') onNavigateWorkspace('standards');
    else if (tab === 'playbook') onNavigateWorkspace('training');
  };

  // Continuous learning feed state
  const [detectedRelease, setDetectedRelease] = useState<string>('Brazil');
  const [practices, setPractices] = useState<LearningBestPracticeRecord[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [bpTitle, setBpTitle] = useState('');
  const [bpSummary, setBpSummary] = useState('');
  const [bpVersion, setBpVersion] = useState<'csdm4' | 'csdm5' | 'csdm6_preview' | 'brazil_release'>('brazil_release');
  const [bpCategory, setBpCategory] = useState<'release_delta' | 'csdm_modeling' | 'ai_governance' | 'cmdb_hygiene' | 'regulatory'>('release_delta');
  const [bpSourceLabel, setBpSourceLabel] = useState('');
  const [bpSourceUrl, setBpSourceUrl] = useState('');
  const [bpError, setBpError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(TRAINING_DOC_URL)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((t) => {
        if (!cancelled) setMarkdown(t);
      })
      .catch((e) => {
        if (!cancelled) setError(`Could not load the training document (${e.message}).`);
      });
    fetchLearningBestPractices()
      .then((res) => {
        if (cancelled) return;
        setDetectedRelease(res.detectedRelease || 'Brazil');
        setPractices(res.practices || []);
      })
      .catch(() => {
        // non-blocking if unauthenticated or offline
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAddPractice = async (e: React.FormEvent) => {
    e.preventDefault();
    setBpError(null);
    try {
      const res = await addLearningBestPractice({
        csdmVersion: bpVersion,
        category: bpCategory,
        title: bpTitle,
        summary: bpSummary,
        sourceLabel: bpSourceLabel,
        sourceUrl: bpSourceUrl,
      });
      setPractices((prev) => [res.practice, ...prev]);
      setShowAddForm(false);
      setBpTitle('');
      setBpSummary('');
      setBpSourceLabel('');
      setBpSourceUrl('');
    } catch (err: any) {
      setBpError(err?.message || 'Could not add best practice.');
    }
  };

  const doc = useMemo(() => (markdown ? splitSections(markdown) : null), [markdown]);

  const visibleSections = useMemo(() => {
    if (!doc) return [];
    const q = query.trim().toLowerCase();
    if (!q) return doc.sections;
    return doc.sections.filter((s) => s.title.toLowerCase().includes(q) || s.body.toLowerCase().includes(q));
  }, [doc, query]);

  // Filtered Glossary
  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    return CSDM_GLOSSARY.filter((item) => {
      const matchesDomain = glossaryDomain === 'ALL' || item.domain === glossaryDomain;
      if (!matchesDomain) return false;
      if (!q) return true;
      return (
        item.term.toLowerCase().includes(q) ||
        item.definition.toLowerCase().includes(q) ||
        (item.relatedTables && item.relatedTables.some((t) => t.toLowerCase().includes(q)))
      );
    });
  }, [glossaryQuery, glossaryDomain]);

  // Unique Glossary Domains
  const glossaryDomains = useMemo(() => {
    return ['ALL', ...Array.from(new Set(CSDM_GLOSSARY.map((g) => g.domain)))];
  }, []);

  // Filtered Standards
  const filteredStandards = useMemo(() => {
    return STANDARDS_LIST.filter((s) => {
      if (standardsCategory === 'ALL') return true;
      return s.category === standardsCategory;
    });
  }, [standardsCategory]);

  const standardsCategories = useMemo(() => {
    return ['ALL', ...Array.from(new Set(STANDARDS_LIST.map((s) => s.category)))];
  }, []);

  useEffect(() => {
    if (!doc || !activeId || learningTab !== 'playbook') return;
    const el = document.getElementById(`training-${activeId}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [doc, activeId, learningTab]);

  return (
    <div className="flex-1 flex overflow-hidden bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      {/* Sidebar navigation */}
      <aside className="hidden lg:flex w-72 shrink-0 flex-col border-r border-[var(--color-border-default)] bg-[var(--color-bg-surface)]">
        <div className="p-4 border-b border-[var(--color-border-default)] space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[var(--color-link)] uppercase">
            <GraduationCap className="w-4 h-4" /> Training Center
          </div>

          {/* 4-Way Tab Selector */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[11px]">
            <button
              type="button"
              onClick={() => selectTrainingTab('playbook')}
              className={`py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition ${
                learningTab === 'playbook'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-xs'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">CSDM Guide</span>
            </button>
            <button
              type="button"
              onClick={() => selectTrainingTab('glossary')}
              className={`py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition ${
                learningTab === 'glossary'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-xs'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <BookMarked className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Glossary</span>
            </button>
            <button
              type="button"
              onClick={() => selectTrainingTab('standards')}
              className={`py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition ${
                learningTab === 'standards'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-xs'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <Scale className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Standards</span>
            </button>
            <button
              type="button"
              onClick={() => selectTrainingTab('brazil_continuous')}
              className={`py-1.5 px-2 rounded-lg font-semibold flex items-center justify-center gap-1.5 transition ${
                learningTab === 'brazil_continuous'
                  ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-xs'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Brazil &amp; Updates</span>
            </button>
          </div>

          {/* Contextual search in sidebar */}
          {learningTab === 'playbook' && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search topics, e.g. PI 2.0, IRE"
                aria-label="Search training content"
                className="ui-input w-full rounded-lg pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
          )}

          {learningTab === 'glossary' && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-text-secondary)]" />
              <input
                type="search"
                value={glossaryQuery}
                onChange={(e) => setGlossaryQuery(e.target.value)}
                placeholder="Search definitions, terms..."
                aria-label="Search glossary terms"
                className="ui-input w-full rounded-lg pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
          )}
        </div>

        {/* Sidebar Body */}
        <nav className="flex-1 overflow-y-auto p-2" aria-label="Training sections">
          {learningTab === 'playbook' && (
            <>
              {visibleSections.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setActiveId(s.id)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs leading-snug transition ${
                    activeId === s.id
                      ? 'bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] font-semibold'
                      : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]'
                  }`}
                >
                  <span className="font-mono text-[10px] text-[var(--color-link)] mr-2">{String(idx + 1).padStart(2, '0')}</span>
                  {s.title}
                </button>
              ))}
              {doc && visibleSections.length === 0 && (
                <p className="px-3 py-4 text-xs text-[var(--color-text-secondary)]">No section mentions "{query}".</p>
              )}
            </>
          )}

          {learningTab === 'glossary' && (
            <div className="p-2 space-y-2">
              <div className="text-[11px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider flex items-center gap-1.5">
                <Filter className="w-3 h-3" /> Filter by Domain
              </div>
              <div className="flex flex-col gap-1">
                {glossaryDomains.map((dom) => (
                  <button
                    key={dom}
                    type="button"
                    onClick={() => setGlossaryDomain(dom)}
                    className={`text-left px-2.5 py-1.5 rounded-lg text-xs transition ${
                      glossaryDomain === dom
                        ? 'bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] font-bold'
                        : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]'
                    }`}
                  >
                    {dom === 'ALL' ? 'All Domains' : dom}
                  </button>
                ))}
              </div>
              <div className="pt-2 border-t border-[var(--color-border-default)] text-[11px] text-[var(--color-text-secondary)]">
                Showing {filteredGlossary.length} of {CSDM_GLOSSARY.length} terms
              </div>
            </div>
          )}

          {learningTab === 'standards' && (
            <div className="p-2 space-y-2">
              <div className="text-[11px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider flex items-center gap-1.5">
                <Filter className="w-3 h-3" /> Filter Category
              </div>
              <div className="flex flex-col gap-1">
                {standardsCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setStandardsCategory(cat)}
                    className={`text-left px-2.5 py-1.5 rounded-lg text-xs transition ${
                      standardsCategory === cat
                        ? 'bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] font-bold'
                        : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)]'
                    }`}
                  >
                    {cat === 'ALL' ? 'All Categories' : cat}
                  </button>
                ))}
              </div>
              <div className="pt-2 border-t border-[var(--color-border-default)] text-[11px] text-[var(--color-text-secondary)]">
                {filteredStandards.length} Authoritative Frameworks
              </div>
            </div>
          )}

          {learningTab === 'brazil_continuous' && (
            <div className="p-3 text-[11px] text-[var(--color-text-secondary)] space-y-3">
              <div className="p-2.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
                <div className="font-semibold text-[var(--color-text-primary)]">Continuous Best Practices</div>
                <p>Tracks ServiceNow Brazil release deltas, Otto CMDB AI Agents, SICT AI governance and CSDM 6+ preview rules.</p>
              </div>
              <div className="text-[10px] text-[var(--color-link)] font-mono">
                Active Release Target: {detectedRelease}
              </div>
            </div>
          )}
        </nav>

        {/* Footnote */}
        <div className="p-3 border-t border-[var(--color-border-default)]">
          <a
            href={TRAINING_DOC_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)] transition"
          >
            <span className="flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-[var(--color-link)]" /> Full Source .md
            </span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
        </div>
      </aside>

      {/* Main Content Pane */}
      <div ref={scrollRef} className="flex-1 min-w-0 overflow-y-auto">
        <div className="max-w-[980px] mx-auto px-[var(--page-px,1.5rem)] py-[var(--page-py,1.5rem)] space-y-6">
          {/* Mobile Tab Switcher */}
          <div className="lg:hidden grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-xs">
            <button
              type="button"
              onClick={() => selectTrainingTab('playbook')}
              className={`py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 ${
                learningTab === 'playbook' ? 'ui-btn-primary' : 'ui-btn-secondary'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> Guide
            </button>
            <button
              type="button"
              onClick={() => selectTrainingTab('glossary')}
              className={`py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 ${
                learningTab === 'glossary' ? 'ui-btn-primary' : 'ui-btn-secondary'
              }`}
            >
              <BookMarked className="w-3.5 h-3.5" /> Glossary
            </button>
            <button
              type="button"
              onClick={() => selectTrainingTab('standards')}
              className={`py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 ${
                learningTab === 'standards' ? 'ui-btn-primary' : 'ui-btn-secondary'
              }`}
            >
              <Scale className="w-3.5 h-3.5" /> Standards
            </button>
            <button
              type="button"
              onClick={() => selectTrainingTab('brazil_continuous')}
              className={`py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 ${
                learningTab === 'brazil_continuous' ? 'ui-btn-primary' : 'ui-btn-secondary'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" /> Brazil &amp; Updates
            </button>
          </div>

          {/* TAB 1: CSDM 4->5 PLAYBOOK GUIDE */}
          {learningTab === 'playbook' && (
            <>
              <header className="pb-6 border-b border-[var(--color-border-default)]">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-link)]">
                  <BookOpen className="w-4 h-4" /> Comprehensive Sourced Architecture Guide
                </div>
                <h1 className="text-2xl lg:text-3xl font-bold tracking-tight mt-1">
                  {doc?.title || 'CMDB and CSDM 4→5 Training'}
                </h1>
                <p className="text-sm text-[var(--color-text-secondary)] mt-2 max-w-2xl">
                  The detailed explanations behind the dashboards and metrics. Every claim carries an explicit confidence tag and
                  the References section quotes the exact primary source text with verified external links.
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-4 text-xs text-[var(--color-text-secondary)]">
                  <span className="inline-flex items-center gap-1">
                    <ConfidenceBadge level="Certain" /> verified against source
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ConfidenceBadge level="Likely" /> strong inference
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ConfidenceBadge level="Guessing" /> estimate, verify locally
                  </span>
                  <a
                    href="#training-references"
                    onClick={(e) => {
                      e.preventDefault();
                      document.getElementById('training-references')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1 text-[var(--color-link)] underline underline-offset-2 ml-auto"
                  >
                    Jump to Primary References <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                {doc?.meta && <p className="text-[11px] font-mono text-[var(--color-text-secondary)] mt-3">{doc.meta}</p>}
              </header>

              {error && (
                <div className="mt-6 flex items-start gap-2 rounded-xl border border-[var(--color-border-default)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] p-4 text-sm">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {error}
                </div>
              )}
              {!doc && !error && <p className="mt-6 text-sm text-[var(--color-text-secondary)]">Loading training content…</p>}

              {visibleSections.map((s, idx) => (
                <section key={s.id} id={`training-${s.id}`} className="scroll-mt-6 pt-8 border-b border-[var(--color-border-default)] pb-8 last:border-b-0">
                  <h2 className="flex items-baseline gap-3 text-lg font-bold text-[var(--color-text-primary)]">
                    <span className="font-mono text-xs text-[var(--color-link)]">{String(idx + 1).padStart(2, '0')}</span>
                    {s.title}
                  </h2>
                  <MarkdownBlock markdown={s.body} />
                </section>
              ))}
            </>
          )}

          {/* TAB 2: CSDM & CMDB GLOSSARY (Moved into Training Center) */}
          {learningTab === 'glossary' && (
            <div className="space-y-6">
              <header className="pb-4 border-b border-[var(--color-border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-link)]">
                    <BookMarked className="w-4 h-4" /> Enterprise CMDB Knowledge Base
                  </div>
                  <h1 className="text-2xl font-bold tracking-tight mt-1 text-[var(--color-text-primary)]">
                    CSDM 5.0 &amp; CMDB Glossary
                  </h1>
                  <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                    Standardized definitions across Enterprise Architecture, SIAM, ITIL 5 and ServiceNow CMDB classes.
                  </p>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={glossaryQuery}
                    onChange={(e) => setGlossaryQuery(e.target.value)}
                    placeholder="Search terminology..."
                    className="ui-input rounded-xl pl-8 pr-3 py-2 text-xs w-64"
                  />
                </div>
              </header>

              {/* Domain Pills */}
              <div className="flex flex-wrap items-center gap-1.5 pb-2">
                {glossaryDomains.map((dom) => (
                  <button
                    key={dom}
                    type="button"
                    onClick={() => setGlossaryDomain(dom)}
                    className={`px-3 py-1 rounded-full text-xs font-medium transition ${
                      glossaryDomain === dom
                        ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] font-semibold'
                        : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] border border-[var(--color-border-default)]'
                    }`}
                  >
                    {dom === 'ALL' ? 'All Terms' : dom}
                  </button>
                ))}
              </div>

              {/* Glossary Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredGlossary.map((item) => (
                  <div key={item.term} className="ui-surface rounded-xl p-5 flex flex-col justify-between space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded font-semibold uppercase bg-[var(--color-bg-subtle)] text-[var(--color-link)] border border-[var(--color-border-default)]">
                          {item.domain}
                        </span>
                        {item.relatedTables && item.relatedTables.length > 0 && (
                          <span className="text-[10px] font-mono text-[var(--color-text-secondary)]">
                            {item.relatedTables[0]}
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-[var(--color-text-primary)]">{item.term}</h3>
                      <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
                        {item.definition}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-[var(--color-border-default)] flex items-center justify-between text-xs">
                      {item.relatedTables && item.relatedTables.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {item.relatedTables.map((tbl) => (
                            <code key={tbl} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">
                              {tbl}
                            </code>
                          ))}
                        </div>
                      )}
                      <a
                        href={item.docUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--color-link)] hover:underline ml-auto"
                      >
                        {item.docLabel} <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>

              {filteredGlossary.length === 0 && (
                <div className="rounded-xl border border-dashed border-[var(--color-border-strong)] p-8 text-center text-[var(--color-text-secondary)] text-sm">
                  No glossary terms matched "{glossaryQuery}".
                </div>
              )}
            </div>
          )}

          {/* TAB 3: STANDARDS AND FRAMEWORKS (Moved into Training Center) */}
          {learningTab === 'standards' && (
            <div className="space-y-6">
              <header className="pb-4 border-b border-[var(--color-border-default)]">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-link)]">
                  <Scale className="w-4 h-4" /> Authoritative Industry Benchmarks
                </div>
                <h1 className="text-2xl font-bold tracking-tight mt-1 text-[var(--color-text-primary)]">
                  Standards &amp; Governance Frameworks
                </h1>
                <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                  Authoritative industry frameworks embedded across CMDB diagnostics, SDLC phases and AI Guardrails.
                </p>
              </header>

              {/* Category Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5 pb-2">
                {standardsCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setStandardsCategory(cat)}
                    className={`px-3 py-1 rounded-full text-xs font-medium transition ${
                      standardsCategory === cat
                        ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] font-semibold'
                        : 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] border border-[var(--color-border-default)]'
                    }`}
                  >
                    {cat === 'ALL' ? 'All Frameworks' : cat}
                  </button>
                ))}
              </div>

              {/* Standards Cards List */}
              <div className="ui-surface rounded-xl divide-y divide-[var(--color-border-default)]">
                {filteredStandards.map((st) => (
                  <div key={st.name} className="p-5 flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-[var(--color-text-primary)]">{st.name}</h3>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded uppercase font-semibold bg-[var(--color-bg-subtle)] text-[var(--color-link)]">
                          {st.category}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
                        <strong>Scope &amp; Coverage:</strong> {st.coverage}
                      </p>
                      <ul className="text-xs text-[var(--color-text-secondary)] space-y-1 list-disc list-inside pt-1">
                        {st.keyPrinciples.map((kp, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {kp}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="shrink-0 flex flex-col md:items-end justify-between gap-3 text-xs">
                      <div className="text-[var(--color-link)] font-semibold flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4 text-[var(--color-action-primary)]" />
                        <span>{st.status}</span>
                      </div>
                      <a
                        href={st.officialDocUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ui-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <span>{st.officialDocLabel}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 4: BRAZIL & CONTINUOUS LEARNING FEED (Verified Primary URLs) */}
          {learningTab === 'brazil_continuous' && (
            <div className="space-y-6 text-xs">
              <header className="pb-4 border-b border-[var(--color-border-default)] flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-link)]">
                    <Sparkles className="w-4 h-4" /> Continuous Best Practices · Active Release Target: {detectedRelease}
                  </div>
                  <h1 className="text-2xl font-bold tracking-tight mt-1 text-[var(--color-text-primary)]">
                    ServiceNow Brazil AI (Otto &amp; SICT) &amp; CSDM 4→5→6+ Learning Hub
                  </h1>
                  <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                    Centralized reference explaining what ServiceNow Brazil embeds natively vs. where this platform closes cross-instance, ITSM and EU regulatory gaps. Every link lands on the exact primary document.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddForm((v) => !v)}
                  className="ui-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Log New Best Practice
                </button>
              </header>

              {showAddForm && (
                <form onSubmit={handleAddPractice} className="ui-surface rounded-xl p-4 space-y-3">
                  <div className="text-xs font-bold text-[var(--color-text-primary)]">Add Verified CSDM / ServiceNow Release Best Practice</div>
                  {bpError && <div className="text-xs text-[var(--color-danger-text)]">{bpError}</div>}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      required
                      value={bpTitle}
                      onChange={(e) => setBpTitle(e.target.value)}
                      placeholder="Practice Title"
                      className="ui-input rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <div className="flex gap-2">
                      <select
                        value={bpVersion}
                        onChange={(e) => setBpVersion(e.target.value as any)}
                        className="ui-input rounded-lg px-2 py-1.5 text-xs flex-1"
                      >
                        <option value="brazil_release">Brazil Release</option>
                        <option value="csdm5">CSDM 5</option>
                        <option value="csdm6_preview">CSDM 6+ Preview</option>
                        <option value="csdm4">CSDM 4</option>
                      </select>
                      <select
                        value={bpCategory}
                        onChange={(e) => setBpCategory(e.target.value as any)}
                        className="ui-input rounded-lg px-2 py-1.5 text-xs flex-1"
                      >
                        <option value="release_delta">Release Delta</option>
                        <option value="csdm_modeling">CSDM Modeling</option>
                        <option value="ai_governance">AI Governance</option>
                        <option value="cmdb_hygiene">CMDB Hygiene</option>
                        <option value="regulatory">Regulatory</option>
                      </select>
                    </div>
                    <input
                      required
                      value={bpSourceLabel}
                      onChange={(e) => setBpSourceLabel(e.target.value)}
                      placeholder="Source Label (e.g. ServiceNow Zurich Docs)"
                      className="ui-input rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <input
                      required
                      value={bpSourceUrl}
                      onChange={(e) => setBpSourceUrl(e.target.value)}
                      placeholder="https://www.servicenow.com/docs/r/..."
                      className="ui-input rounded-lg px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <textarea
                    required
                    rows={3}
                    value={bpSummary}
                    onChange={(e) => setBpSummary(e.target.value)}
                    placeholder="Concise summary of the rule, table impact and human-approval guardrail..."
                    className="ui-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setShowAddForm(false)} className="ui-btn-secondary px-3 py-1.5 rounded-lg">
                      Cancel
                    </button>
                    <button type="submit" className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold">
                      Save Best Practice
                    </button>
                  </div>
                </form>
              )}

              {/* Verified Continuous Learning Feed */}
              <section className="space-y-3">
                <h2 className="text-sm font-bold flex items-center gap-2 text-[var(--color-text-primary)]">
                  <Sparkles className="w-4 h-4 text-[var(--color-action-primary)]" />
                  Curated Release Deltas &amp; CSDM 4/5/6+ Best Practices
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {practices.map((p) => (
                    <article key={p.id} className="ui-surface rounded-xl p-4 flex flex-col justify-between space-y-2">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                          <span className="text-[var(--color-link)] font-semibold">{p.csdmVersion.toUpperCase()} · {p.category}</span>
                          <span className="px-1.5 py-0.5 rounded bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]">{p.verifiedStatus}</span>
                        </div>
                        <h3 className="text-sm font-bold text-[var(--color-text-primary)]">{p.title}</h3>
                        <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">{p.summary}</p>
                      </div>
                      <div className="pt-2 border-t border-[var(--color-border-default)]">
                        <a
                          href={p.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--color-link)] hover:underline"
                        >
                          <span>{p.sourceLabel}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              </section>

              {/* ServiceNow Brazil Native AI Capabilities */}
              <section className="space-y-3">
                <h2 className="text-sm font-bold flex items-center gap-2 text-[var(--color-text-primary)]">
                  <Cpu className="w-4 h-4 text-[var(--color-action-primary)]" />
                  ServiceNow Brazil Embedded AI (Otto &amp; SICT) Reference
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {SERVICENOW_BRAZIL_AI_CAPABILITIES.map((cap) => (
                    <div key={cap.id} className="ui-surface rounded-xl p-4 space-y-1.5">
                      <div className="text-[10px] font-mono text-[var(--color-link)] font-semibold">
                        {cap.brand} (Min: {cap.minRelease})
                      </div>
                      <div className="text-xs font-bold text-[var(--color-text-primary)]">{cap.name}</div>
                      <p className="text-[11px] text-[var(--color-text-secondary)]">{cap.description}</p>
                      <p className="text-[11px] pt-1 border-t border-[var(--color-border-default)] text-[var(--color-text-secondary)]">
                        <strong className="text-[var(--color-text-primary)]">Differentiated Assurance Value:</strong> {cap.ourDifferentiatedValue}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Custom AI Opportunities */}
              <section className="ui-surface rounded-xl p-5 space-y-3">
                <h2 className="text-sm font-bold text-[var(--color-text-primary)]">Where a Custom AI Assurance Layer Adds Unique Value</h2>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {CUSTOM_AI_VALUE_OPPORTUNITIES.map((o) => (
                    <div key={o.rank} className="rounded-lg border border-[var(--color-border-default)] p-3.5">
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-[var(--color-link)]">#{o.rank}</span>
                        <span className="text-[var(--color-text-secondary)]">{o.topics}</span>
                      </div>
                      <div className="text-xs font-bold mt-1 text-[var(--color-text-primary)]">{o.title}</div>
                      <p className="text-[11px] text-[var(--color-text-secondary)] mt-1 leading-snug">{o.summary}</p>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
