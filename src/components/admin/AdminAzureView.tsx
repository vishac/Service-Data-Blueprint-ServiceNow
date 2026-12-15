import React from 'react';
import { CheckCircle2, Cloud, SlidersHorizontal } from 'lucide-react';
import { AutosaveStatus, FieldError, fieldErrorClass, useAutosave } from '../ui/Autosave';
import { AzureEnvironmentConfig, EnterpriseUser } from '../../types/enterprise';
import { AzureConfigResponse, saveAzureConfig } from '../../services/enterpriseApi';
import { ServiceNowWriteControl } from './ServiceNowWriteControl';

interface AdminAzureViewProps {
  currentUser: EnterpriseUser;
  azureRes: AzureConfigResponse | null;
  azureDraft: AzureEnvironmentConfig | null;
  setAzureDraft: React.Dispatch<React.SetStateAction<AzureEnvironmentConfig | null>>;
  domainsInput: string;
  setDomainsInput: (val: string) => void;
  notice: string | null;
  error: string | null;
}

export const AdminAzureView: React.FC<AdminAzureViewProps> = ({
  currentUser,
  azureRes,
  azureDraft,
  setAzureDraft,
  domainsInput,
  setDomainsInput,
  notice,
  error,
}) => {
  const azureValues = azureDraft
    ? {
        environmentName: azureDraft.environmentName,
        subscriptionId: azureDraft.subscriptionId,
        resourceGroup: azureDraft.resourceGroup,
        appServiceName: azureDraft.appServiceName,
        linuxRuntime: azureDraft.linuxRuntime,
        region: azureDraft.region,
        postgresHost: azureDraft.postgresHost,
        postgresPort: Number(azureDraft.postgresPort),
        postgresDb: azureDraft.postgresDb,
        postgresSslMode: azureDraft.postgresSslMode,
        entraTenantId: azureDraft.entraTenantId,
        entraClientId: azureDraft.entraClientId,
        enforce2fa: azureDraft.enforce2fa,
        allowedDomains: domainsInput
          .split(',')
          .map((d) => d.trim())
          .filter(Boolean),
      }
    : {};

  const azureSave = useAutosave(azureValues as Record<string, unknown>, {
    recordId: azureDraft?.id || null,
    resetKey: `azure:${azureDraft?.id || 'none'}`,
    enabled: currentUser.role === 'admin' && Boolean(azureDraft),
    update: (_id, patch) => saveAzureConfig(patch as Partial<AzureEnvironmentConfig>),
  });

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container max-w-[1160px]">
        <div className="border-b border-[var(--color-border-default)] pb-4 flex items-center gap-3">
          <Cloud className="w-6 h-6 text-[var(--color-action-primary)]" />
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
              Azure Environment &amp; Security Settings
            </h1>
            <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
              Configure target Azure Linux App Service, Azure Database for PostgreSQL 16 Flexible Server and Microsoft Entra ID SSO/2FA policies.
            </p>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className="p-3 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/30 text-xs text-[var(--color-success-text)] flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-[var(--color-action-primary)]" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-[var(--color-danger-bg)] border border-[var(--color-danger-text)]/25 text-xs text-[var(--color-danger-text)]"
          >
            {error}
          </div>
        )}

        <div className="ui-surface rounded-xl p-4 space-y-1.5" data-testid="azure-write-pointer">
          <ServiceNowWriteControl canEdit={false} compact />
          <p className="text-[11px] text-[var(--color-text-secondary)]">
            Assessment mode and the ServiceNow write switches are under <strong>ADMIN › Data, Audit &amp; Mode</strong>.
          </p>
        </div>

        {azureRes && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="ui-surface rounded-xl p-4">
              <div className="text-[var(--color-text-secondary)] font-semibold">Linux Node Runtime</div>
              <div className="font-mono font-bold text-[var(--color-text-primary)] mt-1">
                {azureRes.runtimeEnv.nodeVersion}
              </div>
            </div>
            <div className="ui-surface rounded-xl p-4">
              <div className="text-[var(--color-text-secondary)] font-semibold">Entra ID Env Secrets</div>
              <div
                className={`font-bold mt-1 ${
                  azureRes.runtimeEnv.entraIdSecretBound
                    ? 'text-[var(--color-link)]'
                    : 'text-[var(--color-warning-text)]'
                }`}
              >
                {azureRes.runtimeEnv.entraIdSecretBound ? 'Live Entra OAuth Bound' : 'Sandbox Directory Mode'}
              </div>
            </div>
            <div className="ui-surface rounded-xl p-4">
              <div className="text-[var(--color-text-secondary)] font-semibold">PostgreSQL DATABASE_URL</div>
              <div
                className={`font-bold mt-1 ${
                  azureRes.runtimeEnv.databaseUrlBound
                    ? 'text-[var(--color-link)]'
                    : 'text-[var(--color-warning-text)]'
                }`}
              >
                {azureRes.runtimeEnv.databaseUrlBound ? 'PostgreSQL Bound' : 'Temp Relational Store'}
              </div>
            </div>
            <div className="ui-surface rounded-xl p-4">
              <div className="text-[var(--color-text-secondary)] font-semibold">AI &amp; ServiceNow Secrets</div>
              <div className="font-bold text-[var(--color-text-primary)] mt-1">
                AI Engine: {azureRes.runtimeEnv.aiEngineBound ? 'Set' : 'Unset'} · PDI:{' '}
                {azureRes.runtimeEnv.servicenowCredsBound ? 'Set' : 'Unset'}
              </div>
            </div>
          </div>
        )}

        {azureDraft && (
          <form onSubmit={(e) => { e.preventDefault(); void azureSave.flush(); }} className="ui-surface rounded-xl p-6 space-y-5 text-xs">
            <div className="flex items-center justify-between border-b border-[var(--color-border-default)] pb-3">
              <div className="flex items-center gap-2 font-bold text-sm text-[var(--color-text-primary)]">
                <SlidersHorizontal className="w-4 h-4 text-[var(--color-action-primary)]" />
                <span>Azure Linux &amp; PostgreSQL Deployment Topology</span>
              </div>
              <AutosaveStatus status={azureSave} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Environment
                </label>
                <select
                  value={azureDraft.environmentName}
                  onChange={(e) => setAzureDraft({ ...azureDraft, environmentName: e.target.value as any })}
                  className="ui-input w-full rounded-lg px-3 py-2"
                >
                  <option value="Development">Development</option>
                  <option value="Staging">Staging</option>
                  <option value="Production">Production</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Azure Subscription ID
                </label>
                <input
                  value={azureDraft.subscriptionId}
                  onChange={(e) => setAzureDraft({ ...azureDraft, subscriptionId: e.target.value })}
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'subscriptionId')}
                />
                <FieldError status={azureSave} field="subscriptionId" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Resource Group
                </label>
                <input
                  value={azureDraft.resourceGroup}
                  onChange={(e) => setAzureDraft({ ...azureDraft, resourceGroup: e.target.value })}
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'resourceGroup')}
                />
                <FieldError status={azureSave} field="resourceGroup" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Linux App Service Name
                </label>
                <input
                  value={azureDraft.appServiceName}
                  onChange={(e) => setAzureDraft({ ...azureDraft, appServiceName: e.target.value })}
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'appServiceName')}
                />
                <FieldError status={azureSave} field="appServiceName" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Linux Runtime Stack
                </label>
                <input
                  value={azureDraft.linuxRuntime}
                  onChange={(e) => setAzureDraft({ ...azureDraft, linuxRuntime: e.target.value })}
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'linuxRuntime')}
                />
                <FieldError status={azureSave} field="linuxRuntime" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Azure Region
                </label>
                <input
                  value={azureDraft.region}
                  onChange={(e) => setAzureDraft({ ...azureDraft, region: e.target.value })}
                  className={"ui-input w-full rounded-lg px-3 py-2" + fieldErrorClass(azureSave, 'region')}
                />
                <FieldError status={azureSave} field="region" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-3 border-t border-[var(--color-border-default)]">
              <div className="md:col-span-2">
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  PostgreSQL Flexible Server Host
                </label>
                <input
                  value={azureDraft.postgresHost}
                  onChange={(e) => setAzureDraft({ ...azureDraft, postgresHost: e.target.value })}
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'postgresHost')}
                />
                <FieldError status={azureSave} field="postgresHost" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Database Name
                </label>
                <input
                  value={azureDraft.postgresDb}
                  onChange={(e) => setAzureDraft({ ...azureDraft, postgresDb: e.target.value })}
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'postgresDb')}
                />
                <FieldError status={azureSave} field="postgresDb" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  SSL Mode
                </label>
                <select
                  value={azureDraft.postgresSslMode}
                  onChange={(e) => setAzureDraft({ ...azureDraft, postgresSslMode: e.target.value as any })}
                  className="ui-input w-full rounded-lg px-3 py-2 font-mono"
                >
                  <option value="require">require</option>
                  <option value="verify-full">verify-full</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-[var(--color-border-default)]">
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Microsoft Entra Tenant ID
                </label>
                <input
                  value={azureDraft.entraTenantId}
                  onChange={(e) => setAzureDraft({ ...azureDraft, entraTenantId: e.target.value })}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'entraTenantId')}
                />
                <FieldError status={azureSave} field="entraTenantId" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Entra App Registration Client ID
                </label>
                <input
                  value={azureDraft.entraClientId}
                  onChange={(e) => setAzureDraft({ ...azureDraft, entraClientId: e.target.value })}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'entraClientId')}
                />
                <FieldError status={azureSave} field="entraClientId" />
              </div>
              <div>
                <label className="block font-semibold text-[var(--color-text-primary)] mb-1">
                  Allowed Corporate Domains (comma-separated)
                </label>
                <input
                  value={domainsInput}
                  onChange={(e) => setDomainsInput(e.target.value)}
                  className={"ui-input w-full rounded-lg px-3 py-2 font-mono" + fieldErrorClass(azureSave, 'allowedDomains')}
                />
                <FieldError status={azureSave} field="allowedDomains" />
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <input
                id="enforce2fa"
                type="checkbox"
                checked={azureDraft.enforce2fa}
                onChange={(e) => setAzureDraft({ ...azureDraft, enforce2fa: e.target.checked })}
                className="w-4 h-4 accent-[var(--color-action-primary)]"
              />
              <label htmlFor="enforce2fa" className="text-[var(--color-text-primary)] font-semibold">
                Enforce Microsoft Authenticator / TOTP Two-Factor Authentication (2FA) for all users
              </label>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
