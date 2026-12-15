import React, { useState } from 'react';
import {
  X,
  Download,
  FileSpreadsheet,
  FileJson,
  Camera,
  CheckCircle2,
  Shield,
  Printer,
} from 'lucide-react';
import { ConfigurationItem, CiRelationship, UserRole } from '../../types/csdm';

/** Escape CI fields (they come from ServiceNow / uploaded JSON) before writing them into raw HTML. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface ExportModalProps {
  cis: ConfigurationItem[];
  relationships: CiRelationship[];
  userRole: UserRole;
  onClose: () => void;
  onCaptureScreenshot: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  cis,
  relationships,
  userRole,
  onClose,
  onCaptureScreenshot,
}) => {
  const [downloadSuccess, setDownloadSuccess] = useState<string | null>(null);

  const canExport = userRole !== 'viewer';

  const notifySuccess = (name: string) => {
    setDownloadSuccess(name);
    setTimeout(() => setDownloadSuccess(null), 3000);
  };

  const exportCsv = () => {
    const headers = [
      'CI_ID',
      'Name',
      'CSDM_Domain',
      'Tier',
      'CI_Class',
      'Category',
      'Status',
      'Criticality',
      'Environment',
      'Owner',
      'Support_Group',
      'Discovery_Source',
    ];

    const rows = cis.map((c) => [
      `"${c.id}"`,
      `"${c.name.replace(/"/g, '""')}"`,
      `"${c.domain}"`,
      c.tier,
      `"${c.ciClass || ''}"`,
      `"${c.category}"`,
      `"${c.status}"`,
      `"${c.criticality}"`,
      `"${c.environment}"`,
      `"${(c.owner || '').replace(/"/g, '""')}"`,
      `"${(c.supportGroup || '').replace(/"/g, '""')}"`,
      `"${(c.discoverySource || '').replace(/"/g, '""')}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `CMDB_CSDM5_Inventory_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    notifySuccess('CSV Inventory downloaded');
  };

  const exportJsonGraph = () => {
    const data = {
      exportTimestamp: new Date().toISOString(),
      csdmVersion: '5.0',
      nodes: cis,
      edges: relationships,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `CSDM_Graph_Topology_${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    notifySuccess('Graph JSON downloaded');
  };

  const generateAuditReport = () => {
    const missionCritical = cis.filter((c) => c.criticality === 'mission_critical');
    const degradedOrCritical = cis.filter((c) => c.status === 'degraded' || c.status === 'critical');

    const printWindow = window.open('', '_blank');
    if (!printWindow) return;

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>CSDM 5.0 Executive Architecture & CMDB Audit Report</title>
        <style>
          body { font-family: system-ui, sans-serif; padding: 40px; color: #111827; line-height: 1.6; }
          h1 { color: #1f4b99; border-bottom: 2px solid #cbd5e1; padding-bottom: 12px; }
          h2 { margin-top: 28px; color: #111827; }
          table { width: 100%; border-collapse: collapse; margin-top: 16px; }
          th, td { border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; font-size: 13px; }
          th { background: #eef1f5; font-weight: 600; }
          .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; }
          .badge-green { background: #e6f4ea; color: #134e2a; }
          .badge-red { background: #ffe3e3; color: #7a001f; }
          .kpi-box { display: inline-block; width: 22%; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; margin-right: 2%; background: #f6f7f9; }
          .kpi-title { font-size: 11px; color: #4b5563; text-transform: uppercase; }
          .kpi-val { font-size: 20px; font-weight: bold; color: #111827; margin-top: 4px; }
        </style>
      </head>
      <body>
        <h1>CSDM 5.0 Architecture Compliance & CMDB Audit</h1>
        <p><strong>Generated on:</strong> ${new Date().toLocaleString()} | <strong>Auditor:</strong> Role: ${escapeHtml(String(userRole).toUpperCase())}</p>
        <div>
          <div class="kpi-box">
            <div class="kpi-title">Total Active CIs</div>
            <div class="kpi-val">${cis.length}</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-title">Mapped Relationships</div>
            <div class="kpi-val">${relationships.length}</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-title">Mission Critical Assets</div>
            <div class="kpi-val">${missionCritical.length}</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-title">Relationship Coverage</div>
            <div class="kpi-val" style="color: #0a76db;">${
              cis.length > 0
                ? Math.round(
                    (cis.filter((c) =>
                      relationships.some((r) => r.sourceId === c.id || r.targetId === c.id),
                    ).length /
                      cis.length) *
                      100,
                  )
                : 0
            }%</div>
          </div>
        </div>
        <h2>Mission-Critical Configuration Items</h2>
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Name</th>
              <th>Tier</th>
              <th>Category</th>
              <th>Status</th>
              <th>Owner</th>
              <th>Environment</th>
            </tr>
          </thead>
          <tbody>
            ${missionCritical
              .map(
                (c) => `
              <tr>
                <td><code>${escapeHtml(c.id)}</code></td>
                <td><strong>${escapeHtml(c.name)}</strong></td>
                <td>Tier ${escapeHtml(c.tier)}</td>
                <td>${escapeHtml(c.category)}</td>
                <td><span class="badge ${c.status === 'operational' ? 'badge-green' : 'badge-red'}">${escapeHtml(c.status)}</span></td>
                <td>${escapeHtml(c.owner)}</td>
                <td>${escapeHtml(c.environment)}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
        <h2>High-Risk / Degraded Assets Notice</h2>
        <p>${
          degradedOrCritical.length > 0
            ? `${degradedOrCritical.length} assets are currently experiencing active degradation or incident response.`
            : 'All monitored enterprise CIs are operating within baseline healthy thresholds.'
        }</p>
        <script>window.print();</script>
      </body>
      </html>
    `;

    printWindow.document.write(html);
    printWindow.document.close();
    notifySuccess('Executive Audit Report generated');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="ui-surface rounded-2xl w-full max-w-lg overflow-hidden text-xs">
        <div className="p-4 border-b border-[var(--color-border-default)] flex items-center justify-between bg-[var(--color-bg-surface-raised)]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/40 text-[var(--color-success-text)]">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <h2 id="export-modal-title" className="text-sm font-bold text-[var(--color-text-primary)]">
                Export &amp; Compliance Reporting
              </h2>
              <p className="text-[var(--color-text-secondary)] text-[11px]">
                Export CMDB records, relationship matrices and executive audit documentation.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Export Modal"
            className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {downloadSuccess && (
            <div className="p-3 rounded-xl bg-[var(--color-success-bg)] border border-[var(--color-action-primary)]/40 text-[var(--color-success-text)] flex items-center gap-2 text-xs font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{downloadSuccess}</span>
            </div>
          )}

          {!canExport && (
            <div className="p-3 rounded-xl bg-[var(--color-warning-bg)] border border-amber-500/40 text-[var(--color-warning-text)] flex items-center gap-2 text-xs">
              <Shield className="w-4 h-4 shrink-0" />
              <span>
                Role <strong>Viewer</strong> has read-only access. Switch role to export reports.
              </span>
            </div>
          )}

          <button
            type="button"
            disabled={!canExport}
            onClick={exportCsv}
            className="ui-interactive w-full text-left p-3.5 rounded-xl flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed group cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-[var(--color-success-bg)] text-[var(--color-success-text)]">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[var(--color-text-primary)] font-semibold text-xs">
                  CMDB Inventory (CSV)
                </div>
                <div className="text-[11px] text-[var(--color-text-secondary)]">
                  Flat spreadsheet with all {cis.length} CIs, owners, tiers and telemetry.
                </div>
              </div>
            </div>
            <Download className="w-4 h-4 text-[var(--color-text-secondary)] group-hover:text-[var(--color-action-primary)] transition" />
          </button>

          <button
            type="button"
            disabled={!canExport}
            onClick={exportJsonGraph}
            className="ui-interactive w-full text-left p-3.5 rounded-xl flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed group cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-[var(--color-info-bg)] text-[var(--color-info-text)]">
                <FileJson className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[var(--color-text-primary)] font-semibold text-xs">
                  Full Graph Topology (JSON)
                </div>
                <div className="text-[11px] text-[var(--color-text-secondary)]">
                  Adjacency list with {relationships.length} links for Neo4j / GraphDB ingestion.
                </div>
              </div>
            </div>
            <Download className="w-4 h-4 text-[var(--color-text-secondary)] group-hover:text-[#0a76db] dark:group-hover:text-[#6fb5f7] transition" />
          </button>

          <button
            type="button"
            disabled={!canExport}
            onClick={generateAuditReport}
            className="ui-interactive w-full text-left p-3.5 rounded-xl flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed group cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-teal-500/15 text-teal-800 dark:text-teal-300">
                <Printer className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[var(--color-text-primary)] font-semibold text-xs">
                  Executive Architecture Audit Report
                </div>
                <div className="text-[11px] text-[var(--color-text-secondary)]">
                  Print-ready compliance summary with SLA conformance &amp; SPOF risk breakdown.
                </div>
              </div>
            </div>
            <Printer className="w-4 h-4 text-[var(--color-text-secondary)] group-hover:text-teal-700 dark:group-hover:text-teal-300 transition" />
          </button>

          <button
            type="button"
            onClick={() => {
              onCaptureScreenshot();
              onClose();
            }}
            className="ui-interactive w-full text-left p-3.5 rounded-xl flex items-center justify-between group cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]">
                <Camera className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[var(--color-text-primary)] font-semibold text-xs">
                  3D Canvas Snapshot (High-Res PNG)
                </div>
                <div className="text-[11px] text-[var(--color-text-secondary)]">
                  Capture visual topology state from current camera angle.
                </div>
              </div>
            </div>
            <Camera className="w-4 h-4 text-[var(--color-text-secondary)] group-hover:text-amber-600 dark:group-hover:text-amber-400 transition" />
          </button>
        </div>
      </div>
    </div>
  );
};
