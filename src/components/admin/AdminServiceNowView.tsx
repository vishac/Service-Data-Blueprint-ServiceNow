import React, { useEffect, useState } from 'react';
import { Pencil, Play, Plus, Server, ShieldCheck, Trash2 } from 'lucide-react';
import type { PdiConfig, PdiExecutionMode } from '../../types/csdm';
import type { EnterpriseUser } from '../../types/enterprise';
import type { CustomerWithStats, ProjectSummary } from '../../services/enterpriseApi';
import type { PdiSyncResponse } from '../../services/api';
import {
  deleteRegisteredInstance,
  fetchProjectInstanceScope,
  fetchRegisteredInstances,
  previewProjectScopeCounts,
  registerServiceNowInstance,
  saveProjectInstanceScope,
  scanRegisteredInstance,
  testRegisteredInstance,
  updateServiceNowInstance,
  type SafeServiceNowInstance,
} from '../../services/platformApi';
import { ServiceNowConnectionBadge } from '../pdi/ServiceNowConnectionBadge';
import { AdminPdiConnectorPanel } from './AdminPdiConnectorPanel';
import { AdminPdiProvisionPanel } from './AdminPdiProvisionPanel';

interface AdminServiceNowViewProps {
  currentUser: EnterpriseUser;
  customers: CustomerWithStats[];
  projects: ProjectSummary[];
  pdiConfig: PdiConfig;
  onPdiSynced: (res: PdiSyncResponse) => void;
  onDataChanged: () => Promise<void>;
}

export const AdminServiceNowView: React.FC<AdminServiceNowViewProps> = ({
  currentUser,
  customers,
  projects,
  pdiConfig,
  onPdiSynced,
  onDataChanged,
}) => {
  const [subTab, setSubTab] = useState<'instances' | 'global' | 'provision'>('instances');
  const [instances, setInstances] = useState<SafeServiceNowInstance[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [instName, setInstName] = useState('');
  const [instUrl, setInstUrl] = useState('https://');
  const [instCustomerId, setInstCustomerId] = useState(customers[0]?.id || '');
  const [instEnv, setInstEnv] = useState<'prod' | 'subprod' | 'dev' | 'pdi'>('pdi');
  const [instAuth, setInstAuth] = useState<'oauth_client_credentials' | 'oauth_password' | 'basic'>('basic');
  const [instUser, setInstUser] = useState('');
  const [instPass, setInstPass] = useState('');
  const [instClientId, setInstClientId] = useState('');
  const [instClientSecret, setInstClientSecret] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Inline instance editor state
  const [editingInstId, setEditingInstId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editEnv, setEditEnv] = useState<'prod' | 'subprod' | 'dev' | 'pdi'>('pdi');
  const [editAuth, setEditAuth] = useState<'oauth_client_credentials' | 'oauth_password' | 'basic'>('basic');
  const [editUser, setEditUser] = useState('');
  const [editPass, setEditPass] = useState('');
  const [editClientId, setEditClientId] = useState('');
  const [editClientSecret, setEditClientSecret] = useState('');

  // Project binding and partition scope editor
  const [selectedProjectId, setSelectedProjectId] = useState(projects[0]?.id || '');
  const [boundInstanceId, setBoundInstanceId] = useState('');
  const [preferredMode, setPreferredMode] = useState<PdiExecutionMode>('stateless_zero_copy');
  const [scopeMode, setScopeMode] = useState<'all' | 'structured'>('all');
  const [companyName, setCompanyName] = useState('');
  const [sysDomain, setSysDomain] = useState('');
  const [businessService, setBusinessService] = useState('');
  const [environment, setEnvironment] = useState('');
  const [ciClasses, setCiClasses] = useState('');
  const [customPredicate, setCustomPredicate] = useState('');
  const [scopePreview, setScopePreview] = useState<{ totalCis: number; totalRelationships: number; openIncidents: number; scopeLabel: string } | null>(null);
  const [scopeBusy, setScopeBusy] = useState(false);

  const loadInstances = async () => {
    try {
      const res = await fetchRegisteredInstances();
      if (res?.success && Array.isArray(res.data)) setInstances(res.data);
    } catch (err: any) {
      setError(err?.message || 'Failed to load ServiceNow instances.');
    }
  };

  useEffect(() => {
    void loadInstances();
  }, [subTab, pdiConfig.connected, pdiConfig.lastSyncTimestamp]);

  useEffect(() => {
    if (!instCustomerId && customers[0]?.id) setInstCustomerId(customers[0].id);
  }, [customers, instCustomerId]);

  useEffect(() => {
    if (!selectedProjectId && projects[0]?.id) setSelectedProjectId(projects[0].id);
  }, [projects, selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId) return;
    setScopePreview(null);
    fetchProjectInstanceScope(selectedProjectId)
      .then((res) => {
        if (!res?.success) return;
        setBoundInstanceId(res.scope?.instanceId || res.instances?.[0]?.id || '');
        setPreferredMode(res.scope?.preferredMode || 'stateless_zero_copy');
        const f = res.scope?.scopeFilter || { mode: 'all' };
        setScopeMode(f.mode === 'structured' ? 'structured' : 'all');
        setCompanyName(f.companyName || '');
        setSysDomain(f.sysDomain || '');
        setBusinessService(f.businessServiceName || '');
        setEnvironment(f.environment || '');
        setCiClasses(Array.isArray(f.ciClasses) ? f.ciClasses.join(', ') : '');
        setCustomPredicate(f.customPredicate || '');
      })
      .catch(() => {});
  }, [selectedProjectId]);

  if (currentUser.role !== 'admin') {
    return (
      <div className="flex-1 flex items-center justify-center p-8 text-sm text-[var(--color-text-secondary)]">
        System Administrator privileges are required to configure ServiceNow connections.
      </div>
    );
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await registerServiceNowInstance({
        customerId: instCustomerId || customers[0]?.id || '',
        name: instName.trim(),
        instanceUrl: instUrl.trim(),
        environmentType: instEnv,
        authMethod: instAuth,
        username: instUser.trim() || undefined,
        password: instPass || undefined,
        clientId: instClientId.trim() || undefined,
        clientSecret: instClientSecret || undefined,
        gdprPiiMinimization: true,
      });
      setShowAdd(false);
      setInstName('');
      setInstPass('');
      setInstClientSecret('');
      setNotice('ServiceNow instance registered with encrypted credentials.');
      await loadInstances();
      await onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to register instance.');
    }
  };

  const openEdit = (inst: SafeServiceNowInstance) => {
    if (editingInstId === inst.id) {
      setEditingInstId(null);
      return;
    }
    setEditingInstId(inst.id);
    setEditName(inst.name || '');
    setEditUrl(inst.instanceUrl || '');
    setEditEnv(inst.environmentType || 'pdi');
    setEditAuth(inst.authMethod || 'basic');
    setEditUser(inst.usernameHint || '');
    setEditPass('');
    setEditClientId('');
    setEditClientSecret('');
    setError(null);
    setNotice(null);
  };

  const handleTest = async (instId: string) => {
    const fallbackName = instances.find((i) => i.id === instId)?.name || 'ServiceNow instance';
    setBusyId(instId);
    setError(null);
    setNotice(null);
    try {
      const res = await testRegisteredInstance(instId);
      const instName = res?.instance?.name || fallbackName;
      if (res?.success === false) {
        setError(res?.message || `Connection test failed for ${instName}.`);
      } else {
        setNotice(`Verified ${instName} in ${res?.latencyMs ?? 0}ms (${res?.totalCis ?? 0} CIs).`);
      }
      await loadInstances();
      await onDataChanged();
    } catch (err: any) {
      setError(err?.message || `Connection test failed for ${fallbackName}.`);
      await loadInstances();
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = async (instId: string, alsoTest: boolean) => {
    setBusyId(instId);
    setError(null);
    setNotice(null);
    try {
      const res = await updateServiceNowInstance(instId, {
        name: editName.trim() || undefined,
        instanceUrl: editUrl.trim() || undefined,
        environmentType: editEnv,
        authMethod: editAuth,
        username: editUser.trim() || undefined,
        password: editPass || undefined,
        clientId: editClientId.trim() || undefined,
        clientSecret: editClientSecret || undefined,
      });
      setEditingInstId(null);
      setEditPass('');
      setEditClientSecret('');
      await loadInstances();
      if (alsoTest) {
        await handleTest(instId);
        return;
      }
      const savedName = res?.data?.name || editName.trim() || 'ServiceNow instance';
      setNotice(`Updated settings for ${savedName}. Click Connect to verify.`);
      await onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to update ServiceNow instance.');
    } finally {
      setBusyId(null);
    }
  };

  const handleScan = async (instId: string) => {
    setBusyId(instId);
    setError(null);
    setNotice(null);
    try {
      const res = await scanRegisteredInstance(instId);
      const totalCis = res?.scanRun?.miningSummary?.totalCis ?? 0;
      setNotice(`Mined ${totalCis} CIs from instance.`);
      await loadInstances();
      await onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Instance scan failed.');
      await loadInstances();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (instId: string, name: string) => {
    setBusyId(instId);
    setError(null);
    setNotice(null);
    try {
      await deleteRegisteredInstance(instId);
      if (editingInstId === instId) setEditingInstId(null);
      setNotice(`Removed ${name || 'ServiceNow instance'}.`);
      await loadInstances();
      await onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete ServiceNow instance.');
    } finally {
      setBusyId(null);
    }
  };

  const buildFilter = () =>
    scopeMode === 'all'
      ? { mode: 'all' as const }
      : {
          mode: 'structured' as const,
          companyName: companyName.trim() || undefined,
          sysDomain: sysDomain.trim() || undefined,
          businessServiceName: businessService.trim() || undefined,
          environment: environment.trim() || undefined,
          ciClasses: ciClasses.split(',').map((s) => s.trim()).filter(Boolean),
          customPredicate: customPredicate.trim() || undefined,
        };

  const handlePreviewScope = async () => {
    if (!selectedProjectId || !boundInstanceId) return;
    setScopeBusy(true);
    setError(null);
    try {
      const res = await previewProjectScopeCounts(selectedProjectId, {
        instanceId: boundInstanceId,
        scopeFilter: buildFilter(),
      });
      if (res.success) setScopePreview(res.preview);
    } catch (err: any) {
      setError(err?.message || 'Failed to preview matched CIs.');
    } finally {
      setScopeBusy(false);
    }
  };

  const handleSaveScope = async () => {
    if (!selectedProjectId || !boundInstanceId) return;
    setScopeBusy(true);
    setError(null);
    setNotice(null);
    try {
      await saveProjectInstanceScope(selectedProjectId, {
        instanceId: boundInstanceId,
        preferredMode,
        scopeFilter: buildFilter(),
      });
      setNotice('Saved project ServiceNow binding and partition scope.');
      await onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to save project binding.');
    } finally {
      setScopeBusy(false);
    }
  };

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] text-xs">
      <div className="ui-page-container space-y-4">
        <div className="ui-surface rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold flex items-center gap-2">
              <Server className="w-4 h-4 text-[var(--color-action-primary)]" />
              <span>ServiceNow Connection Administration</span>
            </h1>
            <p className="text-[11px] text-[var(--color-text-secondary)] mt-0.5">
              Single administrative control plane for instance credentials, project bindings, OAuth setup and E2E service seeding.
            </p>
          </div>
          <ServiceNowConnectionBadge pdiConfig={pdiConfig} compact />
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-[var(--color-border-default)] pb-2">
          {([
            ['instances', `Instances & Project Scopes (${instances.length})`],
            ['global', 'Global PDI & OAuth Setup'],
            ['provision', 'Provision 5 E2E Services'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`px-3 py-1.5 rounded-lg font-semibold ${
                subTab === key
                  ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)]'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {notice && (
          <div className="p-3 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/40 text-[var(--color-success-text)]">
            {notice}
          </div>
        )}
        {error && (
          <div className="p-3 rounded-xl bg-[var(--color-danger-bg)] border border-red-500/40 text-[var(--color-danger-text)]">
            {error}
          </div>
        )}

        {subTab === 'instances' && (
          <div className="space-y-4">
            <section className="ui-surface rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold">Customer ServiceNow Instances</h2>
                  <p className="text-[11px] text-[var(--color-text-secondary)]">
                    Register instances with AES-256 sealed credentials. Non-admin users can only test or connect already configured instances.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAdd((v) => !v)}
                  className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showAdd ? 'Close Form' : 'Register Instance'}</span>
                </button>
              </div>

              {showAdd && (
                <form onSubmit={handleRegister} className="rounded-xl bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input required value={instName} onChange={(e) => setInstName(e.target.value)} placeholder="Instance label (e.g. Prod ServiceNow)" className="ui-input rounded-lg px-2.5 py-1.5" />
                  <input required value={instUrl} onChange={(e) => setInstUrl(e.target.value)} placeholder="https://<instance>.service-now.com" className="ui-input rounded-lg px-2.5 py-1.5 font-mono" />
                  <select value={instCustomerId} onChange={(e) => setInstCustomerId(e.target.value)} className="ui-input rounded-lg px-2.5 py-1.5">
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                    ))}
                  </select>
                  <select value={instEnv} onChange={(e) => setInstEnv(e.target.value as any)} className="ui-input rounded-lg px-2.5 py-1.5">
                    <option value="pdi">PDI (Developer)</option>
                    <option value="prod">Production</option>
                    <option value="subprod">Sub-Production</option>
                    <option value="dev">Development</option>
                  </select>
                  <select value={instAuth} onChange={(e) => setInstAuth(e.target.value as any)} className="ui-input rounded-lg px-2.5 py-1.5">
                    <option value="basic">Basic Auth (HTTPS)</option>
                    <option value="oauth_password">OAuth 2.0 Password</option>
                    <option value="oauth_client_credentials">OAuth 2.0 Client Credentials</option>
                  </select>
                  {(instAuth === 'basic' || instAuth === 'oauth_password') && (
                    <>
                      <input required value={instUser} onChange={(e) => setInstUser(e.target.value)} placeholder="Username" className="ui-input rounded-lg px-2.5 py-1.5" />
                      <input required type="password" value={instPass} onChange={(e) => setInstPass(e.target.value)} placeholder="Password (sealed)" className="ui-input rounded-lg px-2.5 py-1.5" />
                    </>
                  )}
                  {(instAuth === 'oauth_password' || instAuth === 'oauth_client_credentials') && (
                    <>
                      <input required value={instClientId} onChange={(e) => setInstClientId(e.target.value)} placeholder="OAuth Client ID" className="ui-input rounded-lg px-2.5 py-1.5" />
                      <input required type="password" value={instClientSecret} onChange={(e) => setInstClientSecret(e.target.value)} placeholder="OAuth Client Secret (sealed)" className="ui-input rounded-lg px-2.5 py-1.5" />
                    </>
                  )}
                  <div className="md:col-span-3 text-[11px] text-[var(--color-text-secondary)]">
                    ServiceNow PDIs commonly support Basic Auth (HTTPS) or OAuth 2.0 Password. OAuth 2.0 Client Credentials must be explicitly enabled in ServiceNow System OAuth.
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <button type="button" onClick={() => setShowAdd(false)} className="ui-btn-secondary px-3 py-1.5 rounded-lg">Cancel</button>
                    <button type="submit" className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold">Save Encrypted Instance</button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {instances.map((inst) => {
                  const custName = customers.find((c) => c.id === inst.customerId)?.name || inst.customerId;
                  const busy = busyId === inst.id;
                  const isEditing = editingInstId === inst.id;
                  return (
                    <div key={inst.id} className="rounded-xl border border-[var(--color-border-default)] p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-sm truncate">{inst.name}</div>
                          <div className="text-[11px] font-mono text-[var(--color-link)] truncate">{inst.instanceHost}</div>
                          <div className="text-[10px] text-[var(--color-text-secondary)]">
                            {custName} · {inst.environmentType.toUpperCase()} · {inst.releaseFamily} · {inst.authMethod}
                          </div>
                        </div>
                        <ServiceNowConnectionBadge
                          pdiConfig={pdiConfig}
                          activeInstance={inst}
                          compact
                          showHost={false}
                          busy={busy}
                          onTestConnection={() => void handleTest(inst.id)}
                          onConnect={() => void handleTest(inst.id)}
                        />
                      </div>
                      {inst.lastError && inst.status === 'error' && (
                        <div className="text-[10px] font-mono text-[var(--color-danger-text)] bg-[var(--color-danger-bg)] px-2.5 py-1.5 rounded whitespace-normal break-words">
                          {inst.lastError}
                        </div>
                      )}
                      {isEditing && (
                        <div className="rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] p-3 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="Instance label"
                              className="ui-input rounded-lg px-2 py-1 text-[11px]"
                            />
                            <input
                              value={editUrl}
                              onChange={(e) => setEditUrl(e.target.value)}
                              placeholder="https://<instance>.service-now.com"
                              className="ui-input rounded-lg px-2 py-1 text-[11px] font-mono"
                            />
                            <select
                              value={editEnv}
                              onChange={(e) => setEditEnv(e.target.value as any)}
                              className="ui-input rounded-lg px-2 py-1 text-[11px]"
                            >
                              <option value="pdi">PDI (Developer)</option>
                              <option value="prod">Production</option>
                              <option value="subprod">Sub-Production</option>
                              <option value="dev">Development</option>
                            </select>
                            <select
                              value={editAuth}
                              onChange={(e) => setEditAuth(e.target.value as any)}
                              className="ui-input rounded-lg px-2 py-1 text-[11px]"
                            >
                              <option value="basic">Basic Auth (HTTPS)</option>
                              <option value="oauth_password">OAuth 2.0 Password</option>
                              <option value="oauth_client_credentials">OAuth 2.0 Client Credentials</option>
                            </select>
                            {(editAuth === 'basic' || editAuth === 'oauth_password') && (
                              <>
                                <input
                                  value={editUser}
                                  onChange={(e) => setEditUser(e.target.value)}
                                  placeholder="ServiceNow username"
                                  className="ui-input rounded-lg px-2 py-1 text-[11px]"
                                />
                                <input
                                  type="password"
                                  value={editPass}
                                  onChange={(e) => setEditPass(e.target.value)}
                                  placeholder={inst.hasStoredCredentials ? 'Password (leave blank to keep saved)' : 'Password'}
                                  className="ui-input rounded-lg px-2 py-1 text-[11px]"
                                />
                              </>
                            )}
                            {(editAuth === 'oauth_password' || editAuth === 'oauth_client_credentials') && (
                              <>
                                <input
                                  value={editClientId}
                                  onChange={(e) => setEditClientId(e.target.value)}
                                  placeholder={inst.hasStoredCredentials ? 'OAuth Client ID (leave blank to keep)' : 'OAuth Client ID'}
                                  className="ui-input rounded-lg px-2 py-1 text-[11px]"
                                />
                                <input
                                  type="password"
                                  value={editClientSecret}
                                  onChange={(e) => setEditClientSecret(e.target.value)}
                                  placeholder={inst.hasStoredCredentials ? 'OAuth Client Secret (leave blank to keep)' : 'OAuth Client Secret'}
                                  className="ui-input rounded-lg px-2 py-1 text-[11px]"
                                />
                              </>
                            )}
                          </div>
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setEditingInstId(null)}
                              className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveEdit(inst.id, false)}
                              className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveEdit(inst.id, true)}
                              className="ui-btn-primary px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                            >
                              {busy ? 'Testing...' : 'Save & Test Connection'}
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="flex items-center gap-2 pt-2 border-t border-[var(--color-border-default)]">
                        <button type="button" disabled={!inst.hasStoredCredentials || busy} onClick={() => void handleScan(inst.id)} className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50">
                          <Play className="w-3 h-3" /> Mine Now
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openEdit(inst)}
                          className="ui-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3 h-3" /> {isEditing ? 'Close Edit' : 'Edit'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(inst.id, inst.name)}
                          className="ui-btn-secondary px-2 py-1 rounded-lg text-[var(--color-danger-text)] ml-auto"
                          aria-label={`Delete ${inst.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                {instances.length === 0 && (
                  <div className="md:col-span-2 rounded-lg border border-dashed border-[var(--color-border-strong)] p-5 text-center text-[var(--color-text-secondary)]">
                    No customer ServiceNow instances registered yet. Click Register Instance above to add one.
                  </div>
                )}
              </div>
            </section>

            {/* Project Binding & Partition Scope */}
            <section className="ui-surface rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[var(--color-action-primary)]" />
                    <span>Project Instance Binding &amp; Partition Scope</span>
                  </h2>
                  <p className="text-[11px] text-[var(--color-text-secondary)]">
                    Bind any delivery project to a registered ServiceNow instance and define optional partition filters.
                  </p>
                </div>
                <select
                  aria-label="Select Project"
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="ui-input rounded-lg px-2.5 py-1.5 min-w-[240px]"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.name} ({p.customerName})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select value={boundInstanceId} onChange={(e) => setBoundInstanceId(e.target.value)} className="ui-input rounded-lg px-2.5 py-1.5 min-w-[220px]">
                  <option value="">Select ServiceNow instance...</option>
                  {instances.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.environmentType.toUpperCase()} · {i.status})
                    </option>
                  ))}
                </select>

                <div className="flex items-center bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-0.5">
                  {([
                    ['all', 'Whole Instance'],
                    ['structured', 'Partition Scope'],
                  ] as const).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setScopeMode(m)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                        scopeMode === m ? 'bg-[var(--color-action-primary)] text-[var(--color-action-primary-text)]' : 'text-[var(--color-text-secondary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button type="button" disabled={!boundInstanceId || scopeBusy} onClick={() => void handlePreviewScope()} className="ui-btn-secondary px-2.5 py-1.5 rounded-lg font-semibold disabled:opacity-50">
                  Preview Matched CIs
                </button>
                <button type="button" disabled={!boundInstanceId || scopeBusy} onClick={() => void handleSaveScope()} className="ui-btn-primary px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50">
                  Save Binding &amp; Scope
                </button>
              </div>

              {scopeMode === 'structured' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--color-border-default)]">
                  <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Company name (company.name)" className="ui-input rounded-lg px-2.5 py-1.5" />
                  <input value={sysDomain} onChange={(e) => setSysDomain(e.target.value)} placeholder="Sys Domain (sys_domain.name)" className="ui-input rounded-lg px-2.5 py-1.5" />
                  <input value={businessService} onChange={(e) => setBusinessService(e.target.value)} placeholder="Business Service" className="ui-input rounded-lg px-2.5 py-1.5" />
                  <input value={environment} onChange={(e) => setEnvironment(e.target.value)} placeholder="Environment" className="ui-input rounded-lg px-2.5 py-1.5" />
                  <input value={ciClasses} onChange={(e) => setCiClasses(e.target.value)} placeholder="CI Classes (comma-separated)" className="ui-input rounded-lg px-2.5 py-1.5 font-mono" />
                  <input value={customPredicate} onChange={(e) => setCustomPredicate(e.target.value)} placeholder="Custom SN encoded query" className="ui-input rounded-lg px-2.5 py-1.5 font-mono" />
                </div>
              )}

              {scopePreview && (
                <div className="px-3 py-2 rounded-lg bg-[var(--color-bg-subtle)] font-mono text-[11px] flex flex-wrap gap-4">
                  <span>Scope: <strong>{scopePreview.scopeLabel}</strong></span>
                  <span>Matched CIs: <strong>{scopePreview.totalCis.toLocaleString()}</strong></span>
                  <span>Relationships: <strong>{scopePreview.totalRelationships.toLocaleString()}</strong></span>
                  <span>Incidents: <strong>{scopePreview.openIncidents.toLocaleString()}</strong></span>
                </div>
              )}
            </section>
          </div>
        )}

        {subTab === 'global' && (
          <AdminPdiConnectorPanel pdiConfig={pdiConfig} currentUser={currentUser} onPdiSynced={onPdiSynced} />
        )}

        {subTab === 'provision' && <AdminPdiProvisionPanel onPdiSynced={onPdiSynced} />}
      </div>
    </div>
  );
};
