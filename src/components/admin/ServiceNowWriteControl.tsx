import React, { useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff, RefreshCw, Lock } from 'lucide-react';
import {
  ServiceNowWriteSettings,
  fetchServiceNowWriteSettings,
  saveServiceNowWriteSettings,
} from '../../services/enterpriseApi';

interface Props {
  /** Admins get the switches; everyone else sees the state read-only. */
  canEdit: boolean;
  compact?: boolean;
  onSettings?: (s: ServiceNowWriteSettings) => void;
}

/**
 * Shows whether this app may write to ServiceNow and, for admins, switches it.
 * The server enforces the setting; this panel only displays and changes it.
 */
export const ServiceNowWriteControl: React.FC<Props> = ({ canEdit, compact = false, onSettings }) => {
  const [settings, setSettings] = useState<ServiceNowWriteSettings | null>(null);
  const [dataSourceDraft, setDataSourceDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmAssessment, setConfirmAssessment] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [offReason, setOffReason] = useState('');

  const apply = (s: ServiceNowWriteSettings) => {
    setSettings(s);
    setDataSourceDraft(s.ireDataSource);
    onSettings?.(s);
  };

  const load = async () => {
    setError(null);
    try {
      const res = await fetchServiceNowWriteSettings();
      apply(res.settings);
    } catch (err: any) {
      setError(err?.message || 'Could not read the ServiceNow write setting.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const save = async (patch: Parameters<typeof saveServiceNowWriteSettings>[0]) => {
    setBusy(true);
    setError(null);
    try {
      const res = await saveServiceNowWriteSettings(patch);
      apply(res.settings);
    } catch (err: any) {
      setError(err?.message || 'Could not save the setting.');
    } finally {
      setBusy(false);
    }
  };

  if (!settings) {
    return (
      <div className="ui-surface rounded-xl p-3 text-xs text-[var(--color-text-secondary)]" role="status">
        {error || 'Loading ServiceNow write control…'}
      </div>
    );
  }

  const on = settings.writesEnabled;
  const locked = settings.assessmentMode;
  const stateBadge = locked ? (
    <span
      data-testid="sn-write-state"
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-red-500/40"
    >
      <Lock className="w-3.5 h-3.5" />
      Assessment mode: writes locked OFF
    </span>
  ) : (
    <span
      data-testid="sn-write-state"
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
        on
          ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-action-primary)]/40'
          : 'bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-red-500/40'
      }`}
    >
      {on ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
      {on ? 'ServiceNow writes ON (via IRE)' : 'ServiceNow writes OFF'}
    </span>
  );

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--color-text-secondary)]">
        {stateBadge}
        <span>
          {locked
            ? 'Assessment mode: CI Compass reads ServiceNow and writes nothing. Provisioning and IRE tools are switched off.'
            : on
            ? `CIs and relationships go through IRE (data source "${settings.ireDataSource}")${
                settings.nonCmdbTableWrites ? '; non-CMDB records use the Table API' : '; non-CMDB records are switched off'
              }.`
            : 'An administrator has switched writes off. Dry run still works and writes nothing.'}
        </span>
      </div>
    );
  }

  return (
    <section className="ui-surface rounded-xl p-5 space-y-4 text-xs" aria-labelledby="sn-write-control-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="sn-write-control-title" className="text-sm font-bold text-[var(--color-text-primary)]">
            ServiceNow write control
          </h2>
          <p className="text-[var(--color-text-secondary)] mt-0.5 max-w-3xl">
            One switch for everything this app writes to ServiceNow. When it is off the server refuses every write, including a run
            already in progress. CIs and CI relationships always go through the Identification and Reconciliation Engine
            (identifyreconcile), never straight into cmdb_ci tables. Every change is recorded in the audit log.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {stateBadge}
          <button type="button" onClick={load} className="ui-btn-secondary p-1.5 rounded-lg" aria-label="Reload setting">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-2.5 rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]">
          {error}
        </div>
      )}

      <div
        data-testid="assessment-mode-panel"
        className={`rounded-lg p-3 border ${locked ? 'border-red-500/40 bg-[var(--color-danger-bg)]' : 'border-[var(--color-border-default)]'}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-3xl">
            <span className="font-bold block text-[var(--color-text-primary)]">Assessment mode</span>
            {locked ? (
              <span className="text-[var(--color-text-secondary)]">
                On{settings.assessmentModeSince ? ` since ${settings.assessmentModeSince.replace('T', ' ').slice(0, 16)} UTC` : ''}
                {settings.assessmentModeSource === 'env' ? ', set for the whole deployment' : ''}. Every write, dry run, provisioning run
                and IRE tool is refused by the server and the switches below stay off.{' '}
                {settings.assessmentModeSource === 'env'
                  ? 'It cannot be turned off in the app: remove CI_COMPASS_ASSESSMENT_MODE from the deployment settings.'
                  : 'An admin can turn it off with a reason. That is audit-logged, writes stay off and an evidence pack from a scan that ran while it was off is marked INCOMPLETE.'}
              </span>
            ) : (
              <span className="text-[var(--color-text-secondary)]">
                Use it for a client assessment. It locks ServiceNow writes and provisioning off for this workspace. Turn it on before
                the scan: the evidence pack is complete only if the mode was on for the whole scan.
              </span>
            )}
          </div>
          {locked && canEdit && settings.assessmentModeSource === 'setting' && (
            <div className="flex flex-col items-stretch sm:items-end gap-2 w-full sm:w-auto sm:min-w-[240px]">
              {confirmOff ? (
                <>
                  <label className="w-full text-[11px] text-[var(--color-text-secondary)]">
                    Reason (audit log and evidence pack history)
                    <textarea
                      data-testid="assessment-mode-off-reason"
                      value={offReason}
                      onChange={(e) => setOffReason(e.target.value)}
                      rows={2}
                      maxLength={500}
                      className="ui-input mt-1 w-full rounded-lg p-2 text-xs"
                      placeholder="e.g. Assessment completed and evidence pack issued"
                    />
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="assessment-mode-off-confirm"
                      disabled={busy || offReason.trim().length < 10}
                      onClick={() =>
                        save({ assessmentMode: false, reason: offReason.trim() }).then(() => {
                          setConfirmOff(false);
                          setOffReason('');
                        })
                      }
                      className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50"
                    >
                      Turn off (writes stay off)
                    </button>
                    <button type="button" onClick={() => setConfirmOff(false)} className="ui-btn-secondary px-3 py-1.5 rounded-lg">
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  data-testid="assessment-mode-off"
                  disabled={busy}
                  onClick={() => setConfirmOff(true)}
                  className="ui-btn-secondary px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50"
                >
                  Turn off assessment mode
                </button>
              )}
            </div>
          )}
          {!locked && canEdit && (
            <div className="flex items-center gap-2">
              {confirmAssessment ? (
                <>
                  <button
                    type="button"
                    data-testid="assessment-mode-confirm"
                    disabled={busy}
                    onClick={() => save({ assessmentMode: true }).then(() => setConfirmAssessment(false))}
                    className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50"
                  >
                    Lock writes off
                  </button>
                  <button type="button" onClick={() => setConfirmAssessment(false)} className="ui-btn-secondary px-3 py-1.5 rounded-lg">
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  data-testid="assessment-mode-on"
                  disabled={busy}
                  onClick={() => setConfirmAssessment(true)}
                  className="ui-btn-secondary px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50"
                >
                  Turn on assessment mode
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-3">
        <label className="ui-surface rounded-lg p-3 flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            role="switch"
            aria-checked={on}
            checked={on}
            disabled={!canEdit || busy || locked}
            onChange={(e) => save({ writesEnabled: e.target.checked })}
            className="mt-0.5"
          />
          <span>
            <span className="font-bold block text-[var(--color-text-primary)]">Allow writes to ServiceNow</span>
            <span className="text-[var(--color-text-secondary)]">Master switch. Off blocks IRE and Table API writes. Default: on.</span>
          </span>
        </label>

        <label className="ui-surface rounded-lg p-3 flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            role="switch"
            aria-checked={settings.nonCmdbTableWrites}
            checked={settings.nonCmdbTableWrites}
            disabled={!canEdit || busy || !on || locked}
            onChange={(e) => save({ nonCmdbTableWrites: e.target.checked })}
            className="mt-0.5"
          />
          <span>
            <span className="font-bold block text-[var(--color-text-primary)]">Allow non-CMDB records (Table API)</span>
            <span className="text-[var(--color-text-secondary)]">
              Users, groups, companies, locations, incidents, knowledge and similar records are not CIs, so IRE cannot take them. Off =
              IRE-only writes.
            </span>
          </span>
        </label>

        <div className="ui-surface rounded-lg p-3 space-y-1.5">
          <label htmlFor="sn-ire-ds" className="font-bold block text-[var(--color-text-primary)]">
            IRE data source
          </label>
          <div className="flex gap-1.5">
            <input
              id="sn-ire-ds"
              value={dataSourceDraft}
              disabled={!canEdit || busy}
              onChange={(e) => setDataSourceDraft(e.target.value)}
              className="flex-1 min-w-0 px-2 py-1 rounded border border-[var(--color-border-default)] bg-transparent"
            />
            {canEdit && (
              <button
                type="button"
                disabled={busy || dataSourceDraft.trim() === settings.ireDataSource}
                onClick={() => save({ ireDataSource: dataSourceDraft })}
                className="ui-btn-secondary px-2 rounded disabled:opacity-50"
              >
                Save
              </button>
            )}
          </div>
          <span className="text-[var(--color-text-secondary)] block">
            Must be a choice value of cmdb_ci.discovery_source on the instance (sent as sysparm_data_source).
          </span>
        </div>
      </div>

      <p className="text-[11px] text-[var(--color-text-secondary)]">
        {settings.updatedAt ? `Last changed ${settings.updatedAt.replace('T', ' ').slice(0, 19)} UTC.` : 'Default setting, never changed.'}
        {!canEdit && ' Only a System Administrator can change this.'}
      </p>
    </section>
  );
};
