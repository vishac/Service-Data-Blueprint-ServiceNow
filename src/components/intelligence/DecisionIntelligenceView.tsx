import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Table2,
  UserCheck,
  Layers,
  Info,
} from 'lucide-react';
import {
  CiRelationship,
  ConfigurationItem,
  CsdmVersion,
  DataManagerPolicy,
  DeDuplicationTask,
  DecisionIntelligenceReport,
  DecisionIntelligenceTargetStage,
  DecisionIntelligenceTier,
  HealthIssueItem,
  PdiConfig,
  PdiOperationalData,
} from '../../types/csdm';
import { CustomerScenarioRecord, CustomerTableExceptionRecord } from '../../types/enterprise';
import { CustomerWithStats } from '../../services/enterpriseApi';
import { buildDecisionIntelligencePayload } from '../../services/decisionIntelligence';
import { runDecisionIntelligenceAnalysis } from '../../services/api';
import { CsdmHierarchyMatrix } from '../dashboard/CsdmHierarchyMatrix';
import { CsdmBrutalReadinessView } from '../governance/CsdmBrutalReadinessView';

interface DecisionIntelligenceViewProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  healthIssues: HealthIssueItem[];
  dedupTasks: DeDuplicationTask[];
  dataPolicies: DataManagerPolicy[];
  pdiConfig: PdiConfig;
  operationalData: PdiOperationalData;
  tableExceptions?: CustomerTableExceptionRecord[];
  scenarios?: CustomerScenarioRecord[];
  customers?: CustomerWithStats[];
  initialTier?: DecisionIntelligenceTier;
  onScanPdi: () => void;
  scanningPdi?: boolean;
}

type ActiveSubTab =
  | 'analysis'
  | 'kpis'
  | 'schema_audit'
  | 'brutal_readiness'
  | 'json_output'
  | 'input_payload';

const TIERS: DecisionIntelligenceTier[] = [
  'ALL',
  'Strategic',
  'Tactical',
  'Operational',
  'Administrator',
];
const TARGET_STAGES: DecisionIntelligenceTargetStage[] = ['Crawl', 'Walk', 'Run', 'Fly'];

export const DecisionIntelligenceView: React.FC<DecisionIntelligenceViewProps> = ({
  cis,
  relationships,
  healthIssues,
  dedupTasks,
  dataPolicies,
  pdiConfig,
  operationalData,
  tableExceptions = [],
  scenarios = [],
  customers = [],
  initialTier = 'ALL',
  onScanPdi,
  scanningPdi = false,
}) => {
  const [requestedTier, setRequestedTier] = useState<DecisionIntelligenceTier>(initialTier);
  const [targetStage, setTargetStage] = useState<DecisionIntelligenceTargetStage>('Walk');
  const [selectedCsdmVersion, setSelectedCsdmVersion] = useState<CsdmVersion>(
    pdiConfig.frameworkDetection?.confirmedVersion ||
      pdiConfig.frameworkDetection?.detectedVersion ||
      'csdm5',
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<ActiveSubTab>('analysis');

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [report, setReport] = useState<DecisionIntelligenceReport | null>(null);
  const [serverPayloadSnapshot, setServerPayloadSnapshot] = useState<unknown | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'output' | 'input' | null>(null);

  const scopedExceptions = useMemo(
    () =>
      selectedCustomerId
        ? tableExceptions.filter((e) => e.customerId === selectedCustomerId)
        : tableExceptions,
    [tableExceptions, selectedCustomerId],
  );

  const scopedScenarios = useMemo(
    () =>
      selectedCustomerId
        ? scenarios.filter((s) => s.customerId === selectedCustomerId)
        : scenarios,
    [scenarios, selectedCustomerId],
  );

  // Deterministic live 15-KPI baseline computed directly from live PDI state + Table Exceptions
  const liveInputPayload = useMemo(
    () =>
      buildDecisionIntelligencePayload({
        cis,
        relationships,
        healthIssues,
        dedupTasks,
        dataPolicies,
        pdiConfig,
        operationalData,
        requestedTier,
        targetStage,
        tableExceptions: scopedExceptions,
        scenarios: scopedScenarios,
        csdmVersion: selectedCsdmVersion,
      }),
    [
      cis,
      relationships,
      healthIssues,
      dedupTasks,
      dataPolicies,
      pdiConfig,
      operationalData,
      requestedTier,
      targetStage,
      scopedExceptions,
      scopedScenarios,
      selectedCsdmVersion,
    ],
  );

  const handleRunAnalysis = async () => {
    setIsAnalyzing(true);
    setErrorMessage(null);
    try {
      const res = await runDecisionIntelligenceAnalysis(
        requestedTier,
        targetStage,
        selectedCsdmVersion,
        selectedCustomerId || undefined,
      );
      if (!res.success || !res.report) {
        setErrorMessage(
          res.message || 'Decision Intelligence evaluation failed. Check server logs or API key configuration.',
        );
        return;
      }
      setReport(res.report);
      if (res.inputPayload) setServerPayloadSnapshot(res.inputPayload);
      setActiveTab('analysis');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Network error calling Decision Intelligence endpoint.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleCopyJson = async (kind: 'output' | 'input') => {
    const content =
      kind === 'output'
        ? JSON.stringify(report, null, 2)
        : JSON.stringify(serverPayloadSnapshot || liveInputPayload, null, 2);
    if (!content || content === 'null') return;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedTarget(kind);
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      // Clipboard API unavailable in restricted iframe
    }
  };

  const handleDownloadJson = (kind: 'output' | 'input') => {
    const payload =
      kind === 'output' ? report : serverPayloadSnapshot || liveInputPayload;
    if (!payload) return;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download =
      kind === 'output'
        ? `decision-intelligence-report-${requestedTier.toLowerCase()}.json`
        : `decision-intelligence-telemetry-${requestedTier.toLowerCase()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const measuredCount = liveInputPayload.kpis.filter((k) => k.data_status === 'measured').length;
  const partialCount = liveInputPayload.kpis.filter((k) => k.data_status === 'partial').length;
  const insufficientCount = liveInputPayload.kpis.filter(
    (k) => k.data_status === 'insufficient_data',
  ).length;

  const groupedInsights = useMemo(() => {
    if (!report?.persona_insights) return [];
    const tiers: ('Strategic' | 'Tactical' | 'Operational')[] = ['Strategic', 'Tactical', 'Operational'];
    return tiers
      .map((tier) => ({
        tier,
        items: report.persona_insights.filter((item) => item.governance_tier === tier),
      }))
      .filter((g) => g.items.length > 0);
  }, [report]);

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] text-xs select-text">
      <div className="ui-page-container">
      {/* Header & Controls Bar */}
      <section className="ui-surface rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--color-action-primary)] shrink-0" />
            <h1 className="text-sm font-bold text-[var(--color-text-primary)]">
              Decision Intelligence Advisor
            </h1>
            <span className="text-[var(--color-border-strong)]">·</span>
            <span className="font-mono text-[11px] text-[var(--color-text-primary)] font-medium">
              EA / ESM / SIAM / ITIL 5 &amp; CSDM 4/5
            </span>
            <span className="text-[var(--color-border-strong)]">·</span>
            <span className="font-mono text-[11px] text-[var(--color-link)] font-semibold tabular-nums">
              {liveInputPayload.instance_context.total_cis_synced.toLocaleString()} CIs ·{' '}
              {liveInputPayload.instance_context.total_relationships_synced.toLocaleString()} Rels ·{' '}
              {liveInputPayload.instance_context.available_tables.length} Tables
            </span>
          </div>
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            Governance evaluation grounded in live ServiceNow PDI telemetry across Strategic, Tactical and Operational tiers. The AI narrative is instructed to use only scanned values, but it is LLM output and needs human review.
          </p>
        </div>

        {/* Tier, Target Stage & Primary Action */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Requested Tier */}
          <div className="flex items-center bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-0.5">
            {TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setRequestedTier(tier)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition ${
                  requestedTier === tier
                    ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                }`}
              >
                {tier}
              </button>
            ))}
          </div>

          {/* CSDM 4 vs 5 Selector */}
          <div className="flex items-center gap-1.5 ui-input rounded-lg px-2.5 py-1">
            <span className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)] whitespace-nowrap font-semibold">
              Standard:
            </span>
            <select
              value={selectedCsdmVersion}
              onChange={(e) => setSelectedCsdmVersion(e.target.value as CsdmVersion)}
              className="bg-transparent text-[var(--color-text-primary)] text-[11px] font-semibold outline-none cursor-pointer"
            >
              <option value="csdm5" className="bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]">
                CSDM 5.0
              </option>
              <option value="csdm4" className="bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]">
                CSDM 4.0
              </option>
            </select>
          </div>

          {/* Optional Customer Context Selector */}
          {customers.length > 0 && (
            <div className="flex items-center gap-1.5 ui-input rounded-lg px-2.5 py-1">
              <span className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)] whitespace-nowrap font-semibold">
                Scope:
              </span>
              <select
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                className="bg-transparent text-[var(--color-text-primary)] text-[11px] font-semibold outline-none cursor-pointer max-w-[150px]"
              >
                <option value="" className="bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]">
                  All Customers ({customers.length})
                </option>
                {customers.map((c) => (
                  <option
                    key={c.id}
                    value={c.id}
                    className="bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]"
                  >
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Target CSDM Stage */}
          <div className="flex items-center gap-1.5 ui-input rounded-lg px-2.5 py-1">
            <span className="text-[10px] font-mono uppercase text-[var(--color-text-secondary)] whitespace-nowrap font-semibold">
              Target:
            </span>
            <select
              value={targetStage}
              onChange={(e) => setTargetStage(e.target.value as DecisionIntelligenceTargetStage)}
              className="bg-transparent text-[var(--color-text-primary)] text-[11px] font-semibold outline-none cursor-pointer"
            >
              {TARGET_STAGES.map((stage) => (
                <option key={stage} value={stage} className="bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]">
                  CSDM {stage}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={isAnalyzing}
            onClick={handleRunAnalysis}
            className="ui-btn-primary flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-bold whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isAnalyzing ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Evaluating Telemetry...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                <span>Run Decision Intelligence</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* Live Telemetry Summary Strip */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-3 tabular-nums">
        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            KPIs in Scope ({requestedTier})
          </div>
          <div className="text-xl font-bold font-mono text-[var(--color-text-primary)] mt-1">
            {liveInputPayload.kpis.length}
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {measuredCount} measured · {partialCount} partial · {insufficientCount} insufficient
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            Tables &amp; Exemptions
          </div>
          <div className="text-xl font-bold font-mono text-[var(--color-action-primary)] mt-1">
            {liveInputPayload.instance_context.available_tables.length} Active
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {liveInputPayload.instance_context.unavailable_or_restricted_tables?.length ?? 0} unavail/ACL ·{' '}
            {liveInputPayload.instance_context.table_exceptions_count ?? 0} exempted
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">
            Knowledge, Locations &amp; Users
          </div>
          <div className="text-xl font-bold font-mono text-[var(--color-warning-text)] mt-1">
            {(liveInputPayload.instance_context.knowledge_articles_count ?? 0)} KB ·{' '}
            {(liveInputPayload.instance_context.locations_count ?? 0)} Loc
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {liveInputPayload.instance_context.subscribers_count ?? 0} subscriber links ·{' '}
            {liveInputPayload.observed_gaps.length} gap clusters
          </div>
        </div>

        <div className="ui-surface rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--color-text-secondary)]">Overall AI Readiness</div>
          <div className="text-xl font-bold font-mono text-[#0a76db] dark:text-[#6fb5f7] mt-1">
            {report ? report.metadata.overall_ai_readiness : 'Pending Eval'}
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] font-mono mt-1">
            {report
              ? `${selectedCsdmVersion.toUpperCase()} · ${report.metadata.evaluated_at}`
              : `${selectedCsdmVersion.toUpperCase()} · Target ${targetStage}`}
          </div>
        </div>
      </section>

      {/* Missing PDI Tables Alert when PDI isn't connected or tables are absent */}
      {!pdiConfig.connected && (
        <section className="bg-[var(--color-warning-bg)] border border-[var(--color-warning-text)]/30 text-[var(--color-warning-text)] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">ServiceNow PDI is not currently connected</div>
              <p className="text-[11px] opacity-90 mt-0.5">
                Decision Intelligence strictly evaluates live ServiceNow records without demo fallbacks. Connect and scan your PDI first so all Strategic, Tactical and Operational KPIs are populated.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={scanningPdi}
            onClick={onScanPdi}
            className="ui-btn-secondary px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0"
          >
            {scanningPdi ? 'Scanning PDI...' : 'Connect & Scan PDI'}
          </button>
        </section>
      )}

      {/* API / Evaluation Error Banner */}
      {errorMessage && (
        <section
          role="alert"
          className="bg-[var(--color-danger-bg)] border border-[var(--color-danger-text)]/30 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[var(--color-danger-text)]"
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-bold text-xs">Decision Intelligence Evaluation Notice</div>
              <p className="text-[11px] opacity-90 leading-relaxed break-words">{errorMessage}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {requestedTier === 'ALL' && (
              <button
                type="button"
                onClick={() => {
                  setRequestedTier('Strategic');
                  setErrorMessage(null);
                }}
                className="ui-btn-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-semibold"
              >
                Try Strategic Tier
              </button>
            )}
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={handleRunAnalysis}
              className="ui-btn-primary px-3 py-1.5 rounded-lg text-[11px] font-semibold disabled:opacity-50"
            >
              {isAnalyzing ? 'Retrying...' : 'Retry Evaluation'}
            </button>
          </div>
        </section>
      )}

      {/* Sub-Navigation Tabs + Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border-default)] pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('analysis')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition ${
              activeTab === 'analysis'
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Executive &amp; Tier Analysis</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('kpis')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition ${
              activeTab === 'kpis'
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            <span>15-KPI Live Baseline ({liveInputPayload.kpis.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('schema_audit')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition ${
              activeTab === 'schema_audit'
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>CSDM 5.0 Schema &amp; Plugin Audit</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('brutal_readiness')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition ${
              activeTab === 'brutal_readiness'
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>CSDM 4→5 Drift &amp; Readiness</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('json_output')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition ${
              activeTab === 'json_output'
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
            <span>Strict JSON Contract</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('input_payload')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition ${
              activeTab === 'input_payload'
                ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)] shadow-sm'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
            <span>Input Telemetry Payload</span>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {report && (
            <>
              <button
                type="button"
                onClick={() => handleCopyJson('output')}
                className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg whitespace-nowrap shrink-0 font-semibold"
              >
                <Copy className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                <span>{copiedTarget === 'output' ? 'Copied Report' : 'Copy JSON Report'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadJson('output')}
                className="ui-btn-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg whitespace-nowrap shrink-0 font-semibold"
              >
                <Download className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
                <span>Download JSON</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* TAB 1: EXECUTIVE & TIER ANALYSIS */}
      {activeTab === 'analysis' && (
        <>
          {!report ? (
            <section className="ui-surface rounded-xl p-8 text-center space-y-3">
              <Sparkles className="w-7 h-7 text-[var(--color-action-primary)] mx-auto" />
              <div className="text-sm font-bold text-[var(--color-text-primary)]">
                Ready to Evaluate Live CMDB &amp; CSDM Telemetry
              </div>
              <p className="text-[11px] text-[var(--color-text-secondary)] max-w-2xl mx-auto leading-relaxed">
                Click <span className="text-[var(--color-link)] font-semibold">Run Decision Intelligence</span> to evaluate the deterministic{' '}
                {liveInputPayload.kpis.length} KPIs, {liveInputPayload.instance_context.available_tables.length} populated ServiceNow tables and{' '}
                {liveInputPayload.observed_gaps.length} observed gap clusters against CSDM {targetStage} targets with strict anti-hallucination and anti-AI-abdication guardrails.
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={handleRunAnalysis}
                  className="ui-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-bold disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{isAnalyzing ? 'Evaluating...' : 'Run Decision Intelligence'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('kpis')}
                  className="ui-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold"
                >
                  <span>Inspect 15-KPI Live Baseline</span>
                </button>
              </div>
            </section>
          ) : (
            <div className="space-y-5">
              {/* Executive Summary Headline */}
              <section className="ui-surface rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border-default)] pb-3">
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-text-secondary)]">
                      Executive Verdict · Tier: {report.metadata.requested_tier}
                    </div>
                    <h2 className="text-sm font-bold text-[var(--color-text-primary)] mt-0.5">
                      {report.executive_summary.headline_verdict}
                    </h2>
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <div className="text-[var(--color-text-secondary)]">AI Readiness</div>
                    <div className="text-[#0a76db] dark:text-[#6fb5f7] font-bold">
                      {report.metadata.overall_ai_readiness}
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--color-text-secondary)] leading-relaxed">
                  {report.metadata.data_completeness_note}
                </p>
                {report.metadata.raw_vs_adjusted_note && (
                  <p className="text-[11px] font-mono text-[var(--color-link)] bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg px-3 py-2">
                    Dual-Scoring Note: {report.metadata.raw_vs_adjusted_note}
                  </p>
                )}

                {/* Contrasting Working Well vs Needs Improvement */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
                  {/* What Is Working Well */}
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[var(--color-success-text)] flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-[var(--color-action-primary)]" />
                        <span>What Is Working Well</span>
                      </span>
                      <span className="font-mono text-[10px] text-[var(--color-text-secondary)]">
                        {report.executive_summary.whats_working_well.length} items
                      </span>
                    </div>
                    {report.executive_summary.whats_working_well.length === 0 ? (
                      <div className="text-[var(--color-text-secondary)] text-[11px] py-2">
                        No KPIs currently meet or exceed target thresholds in the evaluated scope.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {report.executive_summary.whats_working_well.map((item, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 rounded-lg bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[var(--color-text-primary)]">{item.kpi_name}</span>
                              <span className="font-mono text-[10px] text-[var(--color-link)] font-semibold shrink-0">
                                {item.tier}
                              </span>
                            </div>
                            <p className="text-[11px] text-[var(--color-text-secondary)]">{item.evidence}</p>
                            <p className="text-[11px] text-[var(--color-success-text)] font-medium">
                              Value: {item.value_created}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* What Needs Improvement */}
                  <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-xl p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[var(--color-warning-text)] flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4" />
                        <span>What Needs Improvement</span>
                      </span>
                      <span className="font-mono text-[10px] text-[var(--color-text-secondary)]">
                        {report.executive_summary.needs_improvement.length} items
                      </span>
                    </div>
                    {report.executive_summary.needs_improvement.length === 0 ? (
                      <div className="text-[var(--color-text-secondary)] text-[11px] py-2">
                        No critical gaps identified.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {report.executive_summary.needs_improvement.map((item, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 rounded-lg bg-[var(--color-bg-surface)] border border-[var(--color-border-default)] space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[var(--color-text-primary)]">{item.kpi_name}</span>
                              <span className="font-mono text-[10px] text-[var(--color-warning-text)] font-semibold shrink-0">
                                {item.tier}
                              </span>
                            </div>
                            <p className="text-[11px] text-[var(--color-text-secondary)]">{item.gap_summary}</p>
                            <div className="text-[10px] text-[var(--color-text-secondary)] space-y-0.5 pt-1 border-t border-[var(--color-border-default)]">
                              <div>
                                <span className="font-mono font-semibold text-[var(--color-text-primary)]">Business:</span>{' '}
                                {item.business_impact}
                              </div>
                              <div>
                                <span className="font-mono font-semibold text-[var(--color-text-primary)]">Cost:</span>{' '}
                                {item.cost_impact}
                              </div>
                              <div>
                                <span className="font-mono font-semibold text-[var(--color-text-primary)]">Risk:</span>{' '}
                                {item.risk_impact}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* BRUTAL AI DEBRIEFING (Watermelon Effects, Ghost Ownership & Blind Spots) */}
              {report.brutal_debrief && (
                <section className="ui-surface rounded-xl p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-default)] pb-2.5">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-[var(--color-danger-text)]" />
                      <h3 className="text-sm font-bold text-[var(--color-text-primary)]">
                        Brutal AI Debriefing — Unvarnished CMDB &amp; CSDM Reality Check
                      </h3>
                    </div>
                    <span className="text-[10px] font-mono text-[var(--color-danger-text)] font-semibold uppercase">
                      Zero Spin · Live PDI Evidence
                    </span>
                  </div>

                  {report.brutal_debrief.watermelon_effects &&
                    report.brutal_debrief.watermelon_effects.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[10px] font-mono uppercase text-[var(--color-danger-text)] font-bold">
                          Watermelon Effects (Green Outside · Red Inside)
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {report.brutal_debrief.watermelon_effects.map((w, idx) => (
                            <div
                              key={idx}
                              className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1.5 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[var(--color-text-primary)]">{w.area}</span>
                                {w.divergence_ratio && (
                                  <span className="font-mono text-[10px] text-[var(--color-danger-text)] font-bold">
                                    {w.divergence_ratio}
                                  </span>
                                )}
                              </div>
                              <div>
                                <span className="font-mono text-[10px] text-[var(--color-success-text)] font-semibold">
                                  Surface Signal:{' '}
                                </span>
                                <span className="text-[var(--color-text-secondary)]">{w.surface_metric}</span>
                              </div>
                              <div>
                                <span className="font-mono text-[10px] text-[var(--color-danger-text)] font-semibold">
                                  Brutal Reality:{' '}
                                </span>
                                <span className="text-[var(--color-text-primary)]">{w.brutal_reality}</span>
                              </div>
                              <div className="text-[10px] font-mono text-[var(--color-text-secondary)] pt-1 border-t border-[var(--color-border-default)]">
                                Evidence: {w.evidence}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
                    <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1.5">
                      <div className="font-mono text-[10px] uppercase text-[var(--color-warning-text)] font-bold">
                        Ghost Ownership &amp; Orphans
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[var(--color-text-secondary)]">
                        {(report.brutal_debrief.ghost_ownership_and_orphans || []).map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1.5">
                      <div className="font-mono text-[10px] uppercase text-[var(--color-warning-text)] font-bold">
                        Silent Duplication &amp; Drift
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[var(--color-text-secondary)]">
                        {(report.brutal_debrief.silent_duplication_and_drift || []).map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1.5">
                      <div className="font-mono text-[10px] uppercase text-[var(--color-warning-text)] font-bold">
                        Knowledge &amp; ITSM Blind Spots
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[var(--color-text-secondary)]">
                        {(report.brutal_debrief.knowledge_and_itsm_blind_spots || []).map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>
              )}

              {/* ADMINISTRATOR GOVERNANCE DEBRIEF (Exposed to System Administrators & Governance Reviews) */}
              {report.admin_governance_debrief && (
                <section className="ui-surface rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-default)] pb-2.5">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[var(--color-action-primary)]" />
                      <h3 className="text-sm font-bold text-[var(--color-text-primary)]">
                        Administrator Governance &amp; Control-Plane Debrief
                      </h3>
                    </div>
                    <span className="text-[10px] font-mono text-[var(--color-link)] font-semibold uppercase">
                      Admin Oversight
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                    {report.admin_governance_debrief.administrator_verdict}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                    <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
                      <div className="font-mono text-[10px] uppercase text-[var(--color-link)] font-bold">
                        Table Reachability &amp; ACL Gaps
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[var(--color-text-secondary)]">
                        {(report.admin_governance_debrief.table_reachability_gaps || []).map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
                      <div className="font-mono text-[10px] uppercase text-[var(--color-warning-text)] font-bold">
                        Exception Audit Warnings
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[var(--color-text-secondary)]">
                        {(report.admin_governance_debrief.exception_audit_warnings || []).map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
                      <div className="font-mono text-[10px] uppercase text-[var(--color-success-text)] font-bold">
                        RBAC &amp; Anti-AI-Abdication Guardrails
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[var(--color-text-secondary)]">
                        {(report.admin_governance_debrief.rbac_and_ai_guardrails || []).map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
                      <div className="font-mono text-[10px] uppercase text-[var(--color-text-primary)] font-bold">
                        Azure &amp; PDI Operational Risks
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[var(--color-text-secondary)]">
                        {(report.admin_governance_debrief.azure_pdi_operational_risks || []).map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>
              )}

              {/* Tier-Grouped Persona Insights */}
              {groupedInsights.map((group) => (
                <section key={group.tier} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-[var(--color-border-default)] pb-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--color-link)] font-mono">
                      {group.tier} Governance Tier ({group.items.length} Persona Evaluations)
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {group.items.map((insight, idx) => (
                      <article
                        key={`${group.tier}-${idx}`}
                        className="ui-surface rounded-xl p-4 space-y-3 flex flex-col justify-between"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="text-[11px] font-mono text-[var(--color-link)] font-semibold flex items-center gap-1.5">
                                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                                <span>{insight.persona}</span>
                              </div>
                              <h4 className="text-sm font-bold text-[var(--color-text-primary)] mt-0.5">
                                {insight.kpi_name}
                              </h4>
                              <div className="text-[11px] text-[var(--color-text-secondary)]">
                                {insight.domain_pillar}
                              </div>
                            </div>
                            <div className="text-right font-mono shrink-0 tabular-nums">
                              <div className="text-base font-bold text-[var(--color-text-primary)]">
                                {insight.current_value === null || insight.current_value === undefined
                                  ? 'Insufficient Data'
                                  : String(insight.current_value)}
                              </div>
                              <div className="text-[10px] text-[var(--color-text-secondary)]">
                                {insight.benchmark_status} · {insight.confidence} Conf.
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                            <div className="bg-[var(--color-success-bg)]/60 border border-[var(--color-border-default)] rounded-lg p-2.5">
                              <div className="font-mono text-[10px] text-[var(--color-success-text)] font-bold uppercase mb-1">
                                Working Well
                              </div>
                              <p className="text-[var(--color-text-primary)] leading-relaxed">{insight.whats_good}</p>
                            </div>
                            <div className="bg-[var(--color-warning-bg)]/50 border border-[var(--color-border-default)] rounded-lg p-2.5">
                              <div className="font-mono text-[10px] text-[var(--color-warning-text)] font-bold uppercase mb-1">
                                Needs Improvement
                              </div>
                              <p className="text-[var(--color-text-primary)] leading-relaxed">
                                {insight.needs_improvement}
                              </p>
                            </div>
                          </div>

                          {insight.missing_fields_and_relationships.length > 0 && (
                            <div className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5 space-y-1.5">
                              <div className="font-mono text-[10px] text-[var(--color-text-secondary)] uppercase font-semibold">
                                Missing Tables, Columns &amp; Relationships
                              </div>
                              {insight.missing_fields_and_relationships.map((mf, mIdx) => (
                                <div key={mIdx} className="text-[11px] text-[var(--color-text-primary)]">
                                  <span className="font-mono text-[var(--color-link)] font-semibold">
                                    {mf.target_object}:
                                  </span>{' '}
                                  <span className="font-mono text-[var(--color-warning-text)] font-semibold">
                                    {mf.missing_items.join(', ')}
                                  </span>{' '}
                                  —{' '}
                                  <span className="text-[var(--color-text-secondary)]">
                                    {mf.why_it_matters_for_ai_and_governance}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="text-[11px] text-[var(--color-text-primary)] space-y-1 bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-2.5">
                            <div>
                              <span className="font-mono text-[10px] text-[var(--color-text-secondary)] uppercase font-semibold">
                                Business Impact:{' '}
                              </span>
                              {insight.impact_assessment.business_impact}
                            </div>
                            <div>
                              <span className="font-mono text-[10px] text-[var(--color-text-secondary)] uppercase font-semibold">
                                Cost Impact:{' '}
                              </span>
                              {insight.impact_assessment.cost_impact}
                            </div>
                            <div>
                              <span className="font-mono text-[10px] text-[var(--color-text-secondary)] uppercase font-semibold">
                                Risk Impact:{' '}
                              </span>
                              {insight.impact_assessment.risk_impact}
                            </div>
                          </div>
                        </div>

                        <div className="pt-2.5 border-t border-[var(--color-border-default)] space-y-2 text-[11px]">
                          <div>
                            <div className="font-mono text-[10px] text-[var(--color-link)] font-bold uppercase">
                              Immediate Remediation
                            </div>
                            <ul className="list-disc list-inside text-[var(--color-text-secondary)] mt-0.5 space-y-0.5">
                              {insight.recommended_path_forward.immediate_actions.map((act, aIdx) => (
                                <li key={aIdx}>{act}</li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <div className="font-mono text-[10px] text-[var(--color-text-secondary)] font-bold uppercase">
                              SIAM / Governance Actions
                            </div>
                            <ul className="list-disc list-inside text-[var(--color-text-secondary)] mt-0.5 space-y-0.5">
                              {insight.recommended_path_forward.governance_and_siam_actions.map(
                                (act, gIdx) => (
                                  <li key={gIdx}>{act}</li>
                                ),
                              )}
                            </ul>
                          </div>
                          <div className="text-[11px] text-[var(--color-info-text)] bg-[var(--color-info-bg)] border border-[#0a76db]/30 rounded-lg px-2.5 py-1.5">
                            <span className="font-mono text-[10px] uppercase font-bold">
                              AI Guardrail:{' '}
                            </span>
                            {insight.recommended_path_forward.ai_implementation_guardrail}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              ))}

              {/* AI Product Readiness Roadmap */}
              <section className="ui-surface rounded-xl p-4 space-y-4">
                <div className="flex items-center gap-2 border-b border-[var(--color-border-default)] pb-2.5">
                  <ShieldCheck className="w-4 h-4 text-[var(--color-action-primary)]" />
                  <h3 className="text-sm font-bold text-[var(--color-text-primary)]">
                    AI Product &amp; Clean CMDB Remediation Roadmap
                  </h3>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="font-mono text-[10px] uppercase text-[var(--color-warning-text)] font-bold">
                      Blockers to Clean AI Product
                    </div>
                    <ul className="space-y-1.5 text-[11px] text-[var(--color-text-primary)]">
                      {report.ai_product_readiness_roadmap.blockers_to_clean_ai_product.map(
                        (blk, idx) => (
                          <li
                            key={idx}
                            className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg px-3 py-2"
                          >
                            {blk}
                          </li>
                        ),
                      )}
                    </ul>
                  </div>

                  <div className="space-y-2">
                    <div className="font-mono text-[10px] uppercase text-[var(--color-success-text)] font-bold">
                      Guardrails Enforced (Anti-AI Abdication)
                    </div>
                    <ul className="space-y-1.5 text-[11px] text-[var(--color-text-primary)]">
                      {report.ai_product_readiness_roadmap.guardrails_enforced.map((g, idx) => (
                        <li
                          key={idx}
                          className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg px-3 py-2"
                        >
                          {g}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="font-mono text-[10px] uppercase text-[var(--color-link)] font-bold">
                    Priority Remediation Sequence
                  </div>
                  <div className="divide-y divide-[var(--color-border-default)] border border-[var(--color-border-default)] rounded-xl overflow-hidden bg-[var(--color-bg-subtle)]">
                    {report.ai_product_readiness_roadmap.priority_remediation_sequence.map(
                      (step) => (
                        <div
                          key={step.priority}
                          className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="space-y-0.5">
                            <div className="font-bold text-[var(--color-text-primary)]">
                              <span className="font-mono text-[var(--color-link)] mr-2">
                                P{step.priority}
                              </span>
                              {step.workstream}
                            </div>
                            <div className="text-[11px] text-[var(--color-text-secondary)]">{step.outcome}</div>
                          </div>
                          <div className="font-mono text-[10px] text-[var(--color-text-secondary)] shrink-0">
                            {step.target_tables_or_relationships.join(', ')}
                          </div>
                        </div>
                      ),
                    )}
                  </div>
                </div>
              </section>
            </div>
          )}
        </>
      )}

      {/* TAB 2: LIVE 15-KPI BASELINE MATRIX */}
      {activeTab === 'kpis' && (
        <section className="ui-surface rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                Deterministic 15-KPI CMDB / CSDM Baseline ({liveInputPayload.kpis.length} KPIs)
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                Calculated live from synchronized ServiceNow tables. Missing tables or columns are explicitly flagged as insufficient_data or partial. Crawl to Fly percentage targets are this app's own thresholds; ServiceNow defines the stages (Foundation, Crawl, Walk, Run, Fly) but publishes no percentage targets.
              </p>
            </div>
            <span className="font-mono text-[11px] text-[var(--color-link)] font-semibold">
              Target Stage: CSDM {targetStage}
            </span>
          </div>

          <div className="ui-table-scroll">
            <table className="ui-table text-left tabular-nums">
              <thead>
                <tr className="font-mono text-[10px] uppercase">
                  <th className="is-pinned-left">ID / Tier</th>
                  <th>Persona &amp; KPI</th>
                  <th>Raw vs. Adjusted Score</th>
                  <th>Status</th>
                  <th>Targets (Crawl → Fly)</th>
                  <th>Tables, Exemptions &amp; Notes</th>
                </tr>
              </thead>
              <tbody className="text-[11px]">
                {liveInputPayload.kpis.map((kpi) => {
                  const rawVal = kpi.raw_value !== undefined ? kpi.raw_value : kpi.current_value;
                  const adjVal =
                    kpi.exception_adjusted_value !== undefined
                      ? kpi.exception_adjusted_value
                      : rawVal;
                  const fmtVal = (v: number | string | null | undefined) =>
                    v === null || v === undefined
                      ? 'Insufficient Data'
                      : `${v}${kpi.unit === '%' ? '%' : kpi.unit ? ` ${kpi.unit}` : ''}`;
                  const hasAdjustedDiff =
                    kpi.exempted_tables && kpi.exempted_tables.length > 0 && adjVal !== rawVal;

                  return (
                    <tr key={kpi.kpi_id} className="align-top">
                      <td className="is-pinned-left font-mono whitespace-nowrap">
                        <div className="text-[var(--color-link)] font-bold">{kpi.kpi_id}</div>
                        <div className="text-[10px] text-[var(--color-text-secondary)]">
                          {kpi.governance_tier}
                        </div>
                      </td>
                      <td className="min-w-[220px]">
                        <div className="font-bold text-[var(--color-text-primary)]">{kpi.kpi_name}</div>
                        <div className="text-[var(--color-text-secondary)] text-[10px] mt-0.5">
                          {kpi.persona}
                        </div>
                      </td>
                      <td className="font-mono whitespace-nowrap space-y-1">
                        <div>
                          <span className="text-[10px] text-[var(--color-text-secondary)]">Raw: </span>
                          <span
                            className={`font-bold ${
                              rawVal === null
                                ? 'text-[var(--color-text-disabled)]'
                                : 'text-[var(--color-text-primary)]'
                            }`}
                          >
                            {fmtVal(rawVal)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-[var(--color-text-secondary)]">Adj: </span>
                          <span
                            className={`font-bold ${
                              hasAdjustedDiff
                                ? 'text-[var(--color-success-text)]'
                                : adjVal === null
                                  ? 'text-[var(--color-text-disabled)]'
                                  : 'text-[var(--color-text-primary)]'
                            }`}
                          >
                            {fmtVal(adjVal)}
                          </span>
                        </div>
                      </td>
                      <td className="font-mono whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            kpi.data_status === 'measured'
                              ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                              : kpi.data_status === 'partial'
                                ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]'
                                : 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]'
                          }`}
                        >
                          {kpi.data_status}
                        </span>
                      </td>
                      <td className="text-[10px] font-mono text-[var(--color-text-secondary)] min-w-[200px]">
                        <div>Crawl: {kpi.target_crawl}</div>
                        <div>Walk: {kpi.target_walk}</div>
                        <div>Run: {kpi.target_run}</div>
                        <div>Fly: {kpi.target_fly}</div>
                      </td>
                      <td className="min-w-[260px] space-y-1">
                        <div className="font-mono text-[10px] text-[var(--color-link)] font-semibold">
                          {kpi.primary_tables.join(', ')}
                        </div>
                        {kpi.exempted_tables && kpi.exempted_tables.length > 0 && (
                          <div className="font-mono text-[10px] text-[var(--color-success-text)] font-semibold">
                            Exempted: {kpi.exempted_tables.join(', ')}
                          </div>
                        )}
                        <div className="text-[var(--color-text-secondary)]">{kpi.notes}</div>
                        {kpi.exception_note && (
                          <div className="text-[10px] text-[var(--color-link)]">{kpi.exception_note}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB: CSDM 5.0 SCHEMA & PLUGIN AUDIT */}
      {activeTab === 'schema_audit' && (
        <section className="ui-surface rounded-xl overflow-hidden p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--color-border-default)] pb-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--color-action-primary)]" />
                <span>ServiceNow PDI Plugin &amp; CSDM 5.0 Schema Availability Audit</span>
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
                Evaluates active ServiceNow plugins, empty tables and uninstalled schemas on instance{' '}
                {pdiConfig.instanceUrl.replace(/^https?:\/\//, '')}.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-[var(--color-text-secondary)] font-semibold">
                PDI Status: {pdiConfig.connected ? 'Connected' : 'Disconnected'}
              </span>
            </div>
          </div>

          {/* Plugin Diagnostic Notice */}
          <div className="p-3.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] text-[11px] space-y-2">
            <div className="font-bold text-[var(--color-text-primary)] flex items-center gap-2">
              <Info className="w-3.5 h-3.5 text-[var(--color-action-primary)]" />
              <span>Grounded Governance &amp; Inactive ServiceNow Plugin Handling</span>
            </div>
            <p className="text-[var(--color-text-secondary)] leading-relaxed">
              In ServiceNow Developer Instances, certain specialized modules require optional store plugins or are inactive by default. 
              Our Decision Intelligence Advisor automatically audits table availability and handles missing schemas per its grounding guardrails:
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1 text-[11px]">
              <div className="p-2.5 rounded bg-[var(--color-bg-surface)] border border-[var(--color-border-default)]">
                <span className="text-[var(--color-danger-text)] font-mono font-bold">
                  Unavailable / ACL Restricted ({liveInputPayload.instance_context.unavailable_or_restricted_tables?.length ?? 0})
                </span>
                <p className="text-[var(--color-text-secondary)] mt-1 leading-relaxed">
                  {(liveInputPayload.instance_context.unavailable_or_restricted_tables || []).length === 0
                    ? 'All scanned tables returned HTTP 200 OK.'
                    : (liveInputPayload.instance_context.unavailable_or_restricted_tables || [])
                        .slice(0, 8)
                        .map((t) => `${t.name} (${t.reachability})`)
                        .join(', ')}
                </p>
              </div>
              <div className="p-2.5 rounded bg-[var(--color-bg-surface)] border border-[var(--color-border-default)]">
                <span className="text-[var(--color-warning-text)] font-mono font-bold">
                  Empty Tables / 0 Rows ({liveInputPayload.instance_context.missing_or_empty_tables.length})
                </span>
                <p className="text-[var(--color-text-secondary)] mt-1 leading-relaxed">
                  {liveInputPayload.instance_context.missing_or_empty_tables.slice(0, 8).join(', ') ||
                    'All expected governance tables populated.'}
                </p>
              </div>
              <div className="p-2.5 rounded bg-[var(--color-bg-surface)] border border-[var(--color-border-default)]">
                <span className="text-[var(--color-success-text)] font-mono font-bold">
                  Approved Table Exceptions ({liveInputPayload.instance_context.table_exceptions_count ?? 0})
                </span>
                <p className="text-[var(--color-text-secondary)] mt-1 leading-relaxed">
                  {(liveInputPayload.instance_context.exempted_tables || []).length === 0
                    ? 'No approved exemptions active. Raw and Exception-Adjusted KPIs match.'
                    : (liveInputPayload.instance_context.exempted_tables || [])
                        .map((e) => `${e.table_name} (${e.reason_category})`)
                        .join(', ')}
                </p>
              </div>
            </div>
          </div>

          {/* Embedded CSDM 5.0 Hierarchy Matrix */}
          <CsdmHierarchyMatrix pdiConfig={pdiConfig} />
        </section>
      )}

      {/* TAB: CSDM 4->5 DRIFT, HUMAN REVIEW & BACKLOG */}
      {activeTab === 'brutal_readiness' && (
        <CsdmBrutalReadinessView
          cis={cis}
          relationships={relationships}
          operationalData={operationalData}
          pdiConfig={pdiConfig}
          dedupTasks={dedupTasks}
          healthIssues={healthIssues}
          tableExceptions={scopedExceptions}
        />
      )}

      {/* TAB 3: STRICT JSON OUTPUT CONTRACT */}
      {activeTab === 'json_output' && (
        <section className="ui-surface rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[var(--color-border-default)] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                Decision Intelligence JSON Output Contract
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)]">
                Strict parseable JSON returned by the Principal EA / ESM / SIAM / ITIL 5 evaluation.
              </p>
            </div>
            {report && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyJson('output')}
                  className="ui-btn-secondary px-2.5 py-1 rounded-md text-[11px] font-semibold"
                >
                  {copiedTarget === 'output' ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadJson('output')}
                  className="ui-btn-secondary px-2.5 py-1 rounded-md text-[11px] font-semibold"
                >
                  Download
                </button>
              </div>
            )}
          </div>
          {!report ? (
            <div className="p-8 text-center text-[var(--color-text-secondary)]">
              Run Decision Intelligence to generate the strict JSON report.
            </div>
          ) : (
            <pre className="p-4 text-[11px] font-mono text-[var(--color-text-primary)] bg-[var(--color-bg-subtle)] overflow-x-auto ui-panel-scroll">
              {JSON.stringify(report, null, 2)}
            </pre>
          )}
        </section>
      )}

      {/* TAB 4: INPUT TELEMETRY PAYLOAD */}
      {activeTab === 'input_payload' && (
        <section className="ui-surface rounded-xl overflow-hidden">
          <div className="p-4 border-b border-[var(--color-border-default)] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                Deterministic Input Telemetry Payload
              </h2>
              <p className="text-[11px] text-[var(--color-text-secondary)]">
                Exact ServiceNow PDI telemetry, 15-KPI metrics and observed gaps sent to the Decision Intelligence evaluator.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopyJson('input')}
                className="ui-btn-secondary px-2.5 py-1 rounded-md text-[11px] font-semibold"
              >
                {copiedTarget === 'input' ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => handleDownloadJson('input')}
                className="ui-btn-secondary px-2.5 py-1 rounded-md text-[11px] font-semibold"
              >
                Download
              </button>
            </div>
          </div>
          <pre className="p-4 text-[11px] font-mono text-[var(--color-text-primary)] bg-[var(--color-bg-subtle)] overflow-x-auto ui-panel-scroll">
            {JSON.stringify(serverPayloadSnapshot || liveInputPayload, null, 2)}
          </pre>
        </section>
      )}
      </div>
    </div>
  );
};
