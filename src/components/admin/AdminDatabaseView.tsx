import React, { useState } from 'react';
import {
  BookOpenCheck,
  CheckCircle2,
  Database,
  Download,
  FileCode2,
  Link2,
  Table2,
} from 'lucide-react';
import { DatabaseSchemaResponse, downloadDatabaseArtifact } from '../../services/enterpriseApi';

interface AdminDatabaseViewProps {
  dbSchema: DatabaseSchemaResponse | null;
  notice: string | null;
  error: string | null;
  setNotice: (msg: string | null) => void;
  setError: (msg: string | null) => void;
}

export const AdminDatabaseView: React.FC<AdminDatabaseViewProps> = ({
  dbSchema,
  notice,
  error,
  setNotice,
  setError,
}) => {
  const [selectedTable, setSelectedTable] = useState<string>('projects');

  const activeTableMeta = dbSchema?.tables.find((t) => t.tableName === selectedTable) || dbSchema?.tables[0];
  const previewRows = (activeTableMeta && dbSchema?.previews[activeTableMeta.tableName]) || [];

  const handleDownload = async (endpoint: string, filename: string) => {
    try {
      await downloadDatabaseArtifact(endpoint, filename);
      setNotice(`Downloaded ${filename} ready for Azure Database for PostgreSQL 16.`);
    } catch (err: any) {
      setError(err?.message || 'Download failed.');
    }
  };

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container max-w-[1360px]">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[var(--color-border-default)] pb-5">
          <div className="flex items-start gap-3">
            <Database className="w-6 h-6 text-[var(--color-action-primary)] mt-0.5 shrink-0" />
            <div>
              <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
                PostgreSQL 16 Schema Explorer &amp; Azure Migration Hub
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                Inspect all {dbSchema?.meta.totalTables || 20} documented relational tables (across 28 RLS-aware PostgreSQL 16 collections) and foreign-key relationships, or download runnable PostgreSQL 16 DDL, SQL data dumps and the complete Azure Linux migration runbook.
              </p>
            </div>
          </div>
          {dbSchema && (
            <div className="text-xs font-mono tabular-nums text-[var(--color-text-secondary)] text-right shrink-0">
              <div>
                Schema {dbSchema.meta.schemaVersion} · {dbSchema.meta.totalTables} Tables ·{' '}
                {dbSchema.meta.totalRecords} Rows
              </div>
              <div className="font-bold text-[var(--color-link)]">
                Engine: {dbSchema.meta.currentEngine} → {dbSchema.meta.targetEngine}
              </div>
            </div>
          )}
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

        {/* DOWNLOADABLE MIGRATION ARTIFACTS */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          <button
            type="button"
            onClick={() => handleDownload('/api/v1/database/export/schema.sql', '01_schema_postgres16.sql')}
            className="ui-interactive p-4 rounded-xl text-left space-y-1.5"
          >
            <div className="flex items-center justify-between text-[var(--color-action-primary)]">
              <FileCode2 className="w-4 h-4" />
              <Download className="w-3.5 h-3.5" />
            </div>
            <div className="text-xs font-bold text-[var(--color-text-primary)]">
              01_schema_postgres16.sql
            </div>
            <div className="text-[11px] text-[var(--color-text-secondary)]">
              {dbSchema?.meta.totalTables || 20} tables, ENUMs, PK/FK constraints, indexes &amp; triggers
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleDownload('/api/v1/database/export/data.sql', '02_data_dump_postgres16.sql')}
            className="ui-interactive p-4 rounded-xl text-left space-y-1.5"
          >
            <div className="flex items-center justify-between text-[var(--color-action-primary)]">
              <Database className="w-4 h-4" />
              <Download className="w-3.5 h-3.5" />
            </div>
            <div className="text-xs font-bold text-[var(--color-text-primary)]">
              02_data_dump_postgres16.sql
            </div>
            <div className="text-[11px] text-[var(--color-text-secondary)]">
              Live idempotent INSERT dump of all current rows
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              handleDownload('/api/v1/database/export/combined.sql', 'azure_postgres16_full_migration.sql')
            }
            className="ui-interactive p-4 rounded-xl text-left space-y-1.5 !bg-[var(--color-success-bg)] !border-[var(--color-action-primary)]"
          >
            <div className="flex items-center justify-between text-[var(--color-success-text)]">
              <Download className="w-4 h-4" />
              <span className="text-[10px] font-mono font-bold">ALL-IN-ONE</span>
            </div>
            <div className="text-xs font-bold text-[var(--color-success-text)]">
              Full Migration Bundle (.sql)
            </div>
            <div className="text-[11px] text-[var(--color-success-text)]/85">
              Combined schema DDL + live data for single psql import
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleDownload('/api/v1/database/export/snapshot.json', 'enterprise_db_snapshot.json')}
            className="ui-interactive p-4 rounded-xl text-left space-y-1.5"
          >
            <div className="flex items-center justify-between text-[#0a76db] dark:text-[#6fb5f7]">
              <Table2 className="w-4 h-4" />
              <Download className="w-3.5 h-3.5" />
            </div>
            <div className="text-xs font-bold text-[var(--color-text-primary)]">
              Relational Snapshot (.json)
            </div>
            <div className="text-[11px] text-[var(--color-text-secondary)]">
              Sanitized full JSON copy for backup or ETL ingestion
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleDownload('/api/v1/database/export/azure-runbook.md', 'AZURE_MIGRATION_RUNBOOK.md')}
            className="ui-interactive p-4 rounded-xl text-left space-y-1.5"
          >
            <div className="flex items-center justify-between text-[var(--color-warning-text)]">
              <BookOpenCheck className="w-4 h-4" />
              <Download className="w-3.5 h-3.5" />
            </div>
            <div className="text-xs font-bold text-[var(--color-text-primary)]">
              Azure Migration Guide (.md)
            </div>
            <div className="text-[11px] text-[var(--color-text-secondary)]">
              Step-by-step Azure CLI, PostgreSQL &amp; Entra ID runbook
            </div>
          </button>
        </div>

        {/* SCHEMA & RELATIONSHIP EXPLORER */}
        {dbSchema && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 ui-surface rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--color-border-default)] text-xs font-bold text-[var(--color-text-primary)]">
                Normalized Tables ({dbSchema.tables.length})
              </div>
              <div className="divide-y divide-[var(--color-border-default)] ui-panel-scroll">
                {dbSchema.tables.map((t) => {
                  const active = activeTableMeta?.tableName === t.tableName;
                  const fkCount = t.columns.filter((c) => c.foreignKey).length;
                  return (
                    <button
                      key={t.tableName}
                      type="button"
                      onClick={() => setSelectedTable(t.tableName)}
                      className={`w-full text-left px-4 py-3 flex items-center justify-between transition ${
                        active
                          ? 'bg-[var(--color-success-bg)] text-[var(--color-success-text)]'
                          : 'hover:bg-[var(--color-bg-hover)] text-[var(--color-text-primary)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-bold truncate">{t.tableName}</div>
                        <div className="text-[11px] text-[var(--color-text-secondary)]">
                          {t.columns.length} cols · {fkCount} FK{fkCount === 1 ? '' : 's'}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-bold text-[var(--color-link)] shrink-0">
                        {t.rowCount} rows
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {activeTableMeta && (
              <div className="lg:col-span-8 space-y-5">
                <div className="ui-surface rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[var(--color-border-default)] flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-sm font-bold text-[var(--color-link)]">
                        public.{activeTableMeta.tableName}
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                        {activeTableMeta.description}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-[var(--color-text-secondary)]">
                      Indexes: {activeTableMeta.indexes.join(', ')}
                    </span>
                  </div>

                  <div className="ui-table-scroll">
                    <table className="ui-table text-left text-xs">
                      <thead>
                        <tr className="text-[11px] uppercase tracking-wider">
                          <th className="is-pinned-left">Column</th>
                          <th>PostgreSQL 16 Type</th>
                          <th>Constraints</th>
                          <th>Foreign Key Relation</th>
                        </tr>
                      </thead>
                      <tbody className="font-mono">
                        {activeTableMeta.columns.map((col) => (
                          <tr key={col.name} className="transition-colors">
                            <td className="is-pinned-left text-[var(--color-text-primary)] font-bold">
                              {col.name}
                            </td>
                            <td className="text-[#0a76db] dark:text-[#6fb5f7] font-semibold">
                              {col.pgType}
                            </td>
                            <td className="text-[11px] text-[var(--color-text-secondary)]">
                              {[
                                col.primaryKey ? 'PRIMARY KEY' : null,
                                col.unique ? 'UNIQUE' : null,
                                !col.nullable ? 'NOT NULL' : 'NULL',
                                col.defaultValue ? `DEFAULT ${col.defaultValue}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </td>
                            <td className="text-[11px] text-[var(--color-link)] font-semibold">
                              {col.foreignKey ? (
                                <span className="inline-flex items-center gap-1">
                                  <Link2 className="w-3 h-3" />
                                  <span>REFERENCES {col.foreignKey}</span>
                                </span>
                              ) : (
                                <span className="text-[var(--color-text-disabled)]">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="ui-surface rounded-xl p-4">
                  <div className="text-xs font-bold text-[var(--color-text-primary)] mb-2">
                    Live Sample Rows ({previewRows.length} shown)
                  </div>
                  <pre className="text-[11px] font-mono text-[var(--color-text-primary)] bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 max-h-56 overflow-auto">
                    {JSON.stringify(previewRows, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}

        {/* AZURE MIGRATION SUMMARY */}
        <div className="ui-surface rounded-xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
              Azure Linux + PostgreSQL 16 Cutover Process
            </h2>
            <span className="text-[11px] font-mono text-[var(--color-link)]">
              Zero-cost embedded PostgreSQL (PGlite) in dev/test · Native cutover via DATABASE_URL
            </span>
          </div>
          <ol className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
            <li className="p-3.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
              <div className="font-mono text-[var(--color-link)] font-bold">
                01. Provision PostgreSQL 16
              </div>
              <p className="text-[var(--color-text-secondary)]">
                Use persisted embedded PostgreSQL (PGlite) locally at zero cost or provision Azure Database for PostgreSQL Flexible Server (v16, SSL required).
              </p>
            </li>
            <li className="p-3.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
              <div className="font-mono text-[var(--color-link)] font-bold">
                02. Apply Schema &amp; Data SQL
              </div>
              <p className="text-[var(--color-text-secondary)]">
                Run <code className="text-[var(--color-text-primary)] font-semibold">psql "$DATABASE_URL" -f 01_schema_postgres16.sql</code> then{' '}
                <code className="text-[var(--color-text-primary)] font-semibold">02_data_dump_postgres16.sql</code>.
              </p>
            </li>
            <li className="p-3.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
              <div className="font-mono text-[var(--color-link)] font-bold">
                03. Bind Entra ID &amp; Key Vault
              </div>
              <p className="text-[var(--color-text-secondary)]">
                Set <code className="text-[var(--color-text-primary)] font-semibold">AZURE_AD_TENANT_ID</code>,{' '}
                <code className="text-[var(--color-text-primary)] font-semibold">AZURE_AD_CLIENT_ID</code>,{' '}
                <code className="text-[var(--color-text-primary)] font-semibold">DATABASE_URL</code> and Conditional Access 2FA.
              </p>
            </li>
            <li className="p-3.5 rounded-lg bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] space-y-1">
              <div className="font-mono text-[var(--color-link)] font-bold">
                04. Deploy Linux App Service
              </div>
              <p className="text-[var(--color-text-secondary)]">
                Deploy Node 22 LTS bundle (<code className="text-[var(--color-text-primary)] font-semibold">npm run build</code>) to Azure App Service Linux on port 3000.
              </p>
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
};
