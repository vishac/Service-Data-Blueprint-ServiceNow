import React, { useState } from 'react';
import { Radar, Upload } from 'lucide-react';
import {
  executePdiProvisioning,
  previewPdiProvisioning,
  type PdiProvisionExecuteData,
  type PdiProvisionPreviewData,
  type PdiSyncResponse,
} from '../../services/api';
import type { ServiceNowWriteSettings } from '../../services/enterpriseApi';
import { ServiceNowWriteControl } from './ServiceNowWriteControl';

const SERVICE_OPTIONS = [
  { key: 'enterprise_retail', label: 'Enterprise Retail', serviceName: 'Omnichannel Retail Checkout & POS' },
  { key: 'healthcare', label: 'Healthcare', serviceName: 'Clinical EHR & Patient Care Portal' },
  { key: 'manufacturing', label: 'Manufacturing', serviceName: 'Smart Factory Manufacturing & MES' },
  { key: 'supply_chain_logistics', label: 'Supply Chain & Logistics', serviceName: 'Supply Chain & Global Logistics Control Tower' },
  { key: 'banking', label: 'Banking', serviceName: 'Core Banking & Real-Time Payments' },
];

interface AdminPdiProvisionPanelProps {
  onPdiSynced: (res: PdiSyncResponse) => void;
}

export const AdminPdiProvisionPanel: React.FC<AdminPdiProvisionPanelProps> = ({ onPdiSynced }) => {
  const [selectedServiceKeys, setSelectedServiceKeys] = useState<string[]>(SERVICE_OPTIONS.map((s) => s.key));
  const [provisionScope, setProvisionScope] = useState<'all' | 'target_7'>('target_7');
  const [previewing, setPreviewing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [preview, setPreview] = useState<PdiProvisionPreviewData | null>(null);
  const [result, setResult] = useState<PdiProvisionExecuteData | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [snWriteSettings, setSnWriteSettings] = useState<ServiceNowWriteSettings | null>(null);

  const handleRunPreview = async () => {
    setPreviewing(true);
    setMessage(null);
    setResult(null);
    try {
      const res = await previewPdiProvisioning(selectedServiceKeys, provisionScope);
      if (res.success && res.preview) {
        setPreview(res.preview);
      } else {
        setMessage({ ok: false, text: res.message || 'Unable to generate preflight preview.' });
      }
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Preflight preview error.' });
    } finally {
      setPreviewing(false);
    }
  };

  const handleExecute = async (dryRun: boolean) => {
    setExecuting(true);
    setMessage(null);
    try {
      const res = await executePdiProvisioning(selectedServiceKeys, provisionScope, dryRun);
      if (res.success && res.dryRun) {
        if (res.provisionResult) setResult(res.provisionResult);
        setMessage({ ok: true, text: res.message || 'Dry run finished. Nothing was written to ServiceNow.' });
      } else if (res.success) {
        if (res.provisionResult) setResult(res.provisionResult);
        onPdiSynced(res);
        setMessage({
          ok: true,
          text: res.message || 'Provisioned E2E services into live ServiceNow PDI and refreshed telemetry.',
        });
      } else {
        setMessage({ ok: false, text: res.message || 'Failed to upload E2E services to ServiceNow PDI.' });
      }
    } catch (err: any) {
      setMessage({ ok: false, text: err?.message || 'Provisioning failed.' });
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="space-y-1">
        <div className="text-sm font-bold text-[var(--color-text-primary)]">
          Provision 5 Cross-Industry End-to-End Services into Live ServiceNow PDI
        </div>
        <p className="text-[11px] text-[var(--color-text-secondary)] leading-relaxed">
          Admin-only seeding of Foundation, Design, Sell/Consume, Technical Services, <code className="font-mono">cmdb_rel_ci</code>, ITSM and Knowledge (<code className="font-mono">kb_knowledge</code>) records via IRE.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setProvisionScope('target_7');
            setPreview(null);
            setResult(null);
          }}
          className={`p-3 rounded-xl border text-left transition ${
            provisionScope === 'target_7'
              ? 'bg-[var(--color-success-bg)]/50 border-[var(--color-action-primary)]'
              : 'bg-[var(--color-bg-subtle)] border-[var(--color-border-default)]'
          }`}
        >
          <div className="font-bold text-[var(--color-text-primary)]">
            7 Target CSDM 5 / AI / Governance Tables (10 Rows Each)
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5 font-mono">
            sn_align_core_planning_item · sn_sbom_doc · alm_ai_system_digital_asset · cmdb_ci_function_ai · service_subscribe_location · cmdb_dup_task · cert_task
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            setProvisionScope('all');
            setPreview(null);
            setResult(null);
          }}
          className={`p-3 rounded-xl border text-left transition ${
            provisionScope === 'all'
              ? 'bg-[var(--color-success-bg)]/50 border-[var(--color-action-primary)]'
              : 'bg-[var(--color-bg-subtle)] border-[var(--color-border-default)]'
          }`}
        >
          <div className="font-bold text-[var(--color-text-primary)]">
            Full E2E Suite (All 5 Services + 38 Tables)
          </div>
          <div className="text-[10px] text-[var(--color-text-secondary)] mt-0.5">
            Includes Foundation, Design, Sell/Consume, Operate CIs, cmdb_rel_ci, ITSM, Knowledge and supplemental CSDM 5 tables.
          </div>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {SERVICE_OPTIONS.map((svc) => {
          const checked = selectedServiceKeys.includes(svc.key);
          return (
            <label
              key={svc.key}
              className={`p-3 rounded-xl border cursor-pointer flex items-start gap-2.5 ${
                checked
                  ? 'bg-[var(--color-success-bg)]/50 border-[var(--color-action-primary)]'
                  : 'bg-[var(--color-bg-subtle)] border-[var(--color-border-default)]'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() =>
                  setSelectedServiceKeys((prev) =>
                    prev.includes(svc.key) ? prev.filter((k) => k !== svc.key) : [...prev, svc.key],
                  )
                }
                className="mt-0.5 accent-[var(--color-action-primary)]"
              />
              <div className="min-w-0">
                <div className="font-bold text-[var(--color-text-primary)]">{svc.label}</div>
                <div className="text-[11px] text-[var(--color-text-secondary)] truncate">{svc.serviceName}</div>
              </div>
            </label>
          );
        })}
      </div>

      <ServiceNowWriteControl canEdit={true} compact onSettings={setSnWriteSettings} />

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={previewing || executing || selectedServiceKeys.length === 0 || snWriteSettings?.assessmentMode === true}
          onClick={() => void handleRunPreview()}
          className="ui-btn-secondary px-4 py-2 rounded-lg font-semibold flex items-center gap-1.5 disabled:opacity-50"
        >
          <Radar className={`w-3.5 h-3.5 ${previewing ? 'animate-spin' : ''}`} />
          <span>{previewing ? 'Running Preflight Check...' : '1. Run PDI Upload Preview'}</span>
        </button>

        {preview && (
          <button
            type="button"
            disabled={executing || previewing || snWriteSettings?.assessmentMode === true}
            onClick={() => void handleExecute(true)}
            className="ui-btn-secondary px-4 py-2 rounded-lg font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Radar className="w-3.5 h-3.5" />
            <span>2a. Dry run (writes nothing)</span>
          </button>
        )}

        {preview && (
          <button
            type="button"
            disabled={executing || previewing || snWriteSettings?.writesEnabled === false}
            onClick={() => void handleExecute(false)}
            className="ui-btn-primary px-4 py-2 rounded-lg font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>
              {executing
                ? 'Uploading to Live PDI...'
                : snWriteSettings?.writesEnabled === false
                  ? '2. Upload blocked: writes are off'
                  : `2. Confirm & Upload ${preview.totalPlannedRecords} Records (IRE)`}
            </span>
          </button>
        )}
      </div>

      {message && (
        <div
          className={`p-3 rounded-xl border ${
            message.ok
              ? 'bg-[var(--color-success-bg)] border-[var(--color-action-primary)]/40 text-[var(--color-success-text)]'
              : 'bg-[var(--color-danger-bg)] border-red-500/40 text-[var(--color-danger-text)]'
          }`}
        >
          {message.text}
        </div>
      )}

      {preview && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-3 gap-2.5 tabular-nums">
            <div className="ui-surface p-3 rounded-xl">
              <div className="text-[10px] text-[var(--color-text-secondary)]">Planned Records</div>
              <div className="text-base font-bold font-mono">{preview.totalPlannedRecords}</div>
            </div>
            <div className="ui-surface p-3 rounded-xl">
              <div className="text-[10px] text-[var(--color-text-secondary)]">Writable Tables</div>
              <div className="text-base font-bold font-mono text-[var(--color-success-text)]">{preview.writableTablesCount}</div>
            </div>
            <div className="ui-surface p-3 rounded-xl">
              <div className="text-[10px] text-[var(--color-text-secondary)]">Blocked / Unavailable</div>
              <div className="text-base font-bold font-mono text-[var(--color-warning-text)]">{preview.blockedOrMissingTablesCount}</div>
            </div>
          </div>

          <div className="ui-surface ui-table-scroll max-h-60 rounded-xl">
            <table className="ui-table text-left text-[11px] font-mono tabular-nums">
              <thead className="uppercase text-[10px]">
                <tr>
                  <th className="is-pinned-left">Table</th>
                  <th>Layer</th>
                  <th>Reachable</th>
                  <th className="text-right">Current</th>
                  <th className="text-right">Planned</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.tableChecks.map((tc) => (
                  <tr key={tc.tableName}>
                    <td className="is-pinned-left font-semibold text-[var(--color-link)]">{tc.tableName}</td>
                    <td className="font-sans text-[var(--color-text-secondary)]">{tc.layer}</td>
                    <td className={tc.reachable ? 'text-[var(--color-success-text)] font-bold' : 'text-[var(--color-danger-text)] font-bold'}>
                      {tc.reachable ? 'YES' : `NO (${tc.httpStatus || 'ERR'})`}
                    </td>
                    <td className="text-right">{tc.existingTotalRows}</td>
                    <td className="text-right font-bold">{tc.plannedRecords}</td>
                    <td className="font-sans text-[var(--color-text-secondary)]">{tc.statusNote}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {result && (
        <div className="p-3.5 rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-2 text-[11px]">
          <div className="font-bold tabular-nums">
            {result.dryRun
              ? `Dry run (nothing written): ${result.createdCount} would create · ${result.reusedCount} match · ${result.skippedCount} skip`
              : `Provisioning complete: ${result.createdCount} created · ${result.reusedCount} reused · ${result.skippedCount} skipped`}
          </div>
          {result.tableResults.length > 0 && (
            <div className="ui-surface ui-table-scroll max-h-48 rounded-lg">
              <table className="ui-table text-left text-[10px] font-mono tabular-nums">
                <thead>
                  <tr>
                    <th className="is-pinned-left">Table</th>
                    <th className="text-right">Created</th>
                    <th className="text-right">Reused</th>
                    <th className="text-right">Skipped</th>
                    <th>Via</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {result.tableResults.map((tr) => (
                    <tr key={tr.tableName}>
                      <td className="is-pinned-left font-semibold text-[var(--color-link)]">{tr.tableName}</td>
                      <td className="text-right text-[var(--color-success-text)] font-bold">{tr.created}</td>
                      <td className="text-right">{tr.reused}</td>
                      <td className="text-right text-[var(--color-warning-text)]">{tr.skipped}</td>
                      <td>{tr.via === 'ire' ? 'IRE' : tr.via === 'table_api' ? 'Table API' : ''}</td>
                      <td className="font-sans text-[var(--color-text-secondary)]">{tr.error || (result.dryRun ? 'Dry run only' : 'Synced')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
