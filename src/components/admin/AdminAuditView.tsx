import React, { useState } from 'react';
import { ScrollText, Search } from 'lucide-react';
import { AuditLogRecord } from '../../types/enterprise';

interface AdminAuditViewProps {
  auditLogs: AuditLogRecord[];
}

export const AdminAuditView: React.FC<AdminAuditViewProps> = ({ auditLogs }) => {
  const [auditSearch, setAuditSearch] = useState('');

  const filtered = auditLogs.filter((al) => {
    if (!auditSearch.trim()) return true;
    const q = auditSearch.toLowerCase();
    return (
      al.actorEmail.toLowerCase().includes(q) ||
      al.action.toLowerCase().includes(q) ||
      al.entityType.toLowerCase().includes(q)
    );
  });

  return (
    <div className="ui-page-scroll bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <div className="ui-page-container max-w-[1320px]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--color-border-default)] pb-4">
          <div className="flex items-center gap-3">
            <ScrollText className="w-6 h-6 text-[var(--color-action-primary)]" />
            <div>
              <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
                Security &amp; Governance Audit Logs
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                Server-verified audit trail across SSO/2FA logins, RBAC changes, SQL exports and project delivery.
              </p>
            </div>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--color-text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filter by email or action..."
              className="ui-input rounded-lg pl-8 pr-3 py-2 text-xs w-full sm:w-64"
            />
          </div>
        </div>

        <div className="ui-surface rounded-xl overflow-hidden">
          <div className="ui-table-scroll">
            <table className="ui-table text-left text-xs">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider">
                  <th className="is-pinned-left">Timestamp (UTC)</th>
                  <th>Actor &amp; Role</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>IP</th>
                  <th>Metadata</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((al) => (
                  <tr key={al.id} className="transition-colors">
                    <td className="is-pinned-left font-mono tabular-nums text-[var(--color-text-secondary)] whitespace-nowrap">
                      {al.createdAt.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td>
                      <div className="font-semibold text-[var(--color-text-primary)]">
                        {al.actorEmail}
                      </div>
                      <div className="text-[11px] text-[var(--color-text-secondary)]">{al.actorRole}</div>
                    </td>
                    <td className="font-mono font-semibold text-[var(--color-link)]">{al.action}</td>
                    <td className="font-mono text-[var(--color-text-primary)]">{al.entityType}</td>
                    <td className="font-mono text-[var(--color-text-secondary)]">{al.ipAddress}</td>
                    <td className="font-mono text-[11px] text-[var(--color-text-secondary)] max-w-xs truncate">
                      {JSON.stringify(al.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
