import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, FileCode2, GitBranch, ShieldCheck } from 'lucide-react';
import type { PluginManifestInfo } from '../../server/servicenowXmlPackager';
import { downloadServiceNowUpdateSetXml, fetchServiceNowPluginManifest } from '../../services/sdbApi';

interface ServiceNowPluginExporterProps {
  pdiInstanceUrl?: string;
}

export const ServiceNowPluginExporter: React.FC<ServiceNowPluginExporterProps> = ({ pdiInstanceUrl }) => {
  const [manifest, setManifest] = useState<PluginManifestInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [downloadedNotice, setDownloadedNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchServiceNowPluginManifest()
      .then((data) => {
        if (active) setManifest(data);
      })
      .catch((err) => {
        if (active) setErrorMsg(err instanceof Error ? err.message : 'Unable to load plugin manifest.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleDownloadXml = async () => {
    setDownloading(true);
    setErrorMsg(null);
    setDownloadedNotice(null);
    try {
      const xml = await downloadServiceNowUpdateSetXml();
      setDownloadedNotice(
        `Downloaded x_1900530_ci_compa_update_set.xml (${Math.round(xml.length / 1024)} KB). Upload it in ServiceNow under System Update Sets > Retrieved Update Sets.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Update Set download failed.');
    } finally {
      setDownloading(false);
    }
  };

  const cleanHost = pdiInstanceUrl ? pdiInstanceUrl.replace(/\/$/, '') : '';

  return (
    <div className="flex-1 overflow-y-auto bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)] p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[var(--color-border)]">
        <div className="space-y-1 max-w-3xl">
          <h1 className="text-xl font-semibold tracking-tight">ServiceNow Native Fluent Plugin</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Install CI Compass natively inside ServiceNow as scoped application <span className="font-mono">x_1900530_ci_compa</span> with zero Docker containers and zero external PostgreSQL database for single-instance deployment.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-text-muted)] pt-1">
            <span>N-2 Verified: Yokohama · Zurich · Brazil</span>
            <span aria-hidden="true">·</span>
            <span>RaptorDB & MariaDB/MySQL safe</span>
            {cleanHost && (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={`${cleanHost}/sys_remote_update_set_list.do`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--color-action-primary)] hover:underline"
                >
                  Open Retrieved Update Sets <ExternalLink className="w-3 h-3" />
                </a>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={downloading}
          onClick={() => void handleDownloadXml()}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--color-action-primary)] text-white text-xs font-medium hover:bg-[var(--color-action-hover)] disabled:opacity-50 whitespace-nowrap"
        >
          <Download className="w-4 h-4" />
          {downloading ? 'Packaging Update Set XML' : 'Download Update Set XML'}
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {downloadedNotice && (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-4 py-3 text-sm flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 shrink-0 text-[var(--color-action-primary)]" />
          <span>{downloadedNotice}</span>
        </div>
      )}

      {loading || !manifest ? (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-8 text-sm text-[var(--color-text-muted)]">
          Inspecting native ServiceNow Fluent package...
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 space-y-1.5">
              <div className="text-xs text-[var(--color-text-muted)]">Application Scope</div>
              <div className="text-base font-semibold font-mono">{manifest.scope}</div>
              <div className="text-xs text-[var(--color-text-secondary)]">
                Version {manifest.version} · No Docker or external SQL required
              </div>
            </div>
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 space-y-1.5">
              <div className="text-xs text-[var(--color-text-muted)]">Release Support Matrix</div>
              <div className="text-sm font-medium">{manifest.supportedReleases.join(' · ')}</div>
              <div className="text-xs text-[var(--color-text-secondary)]">
                Inherits user profile colors and fonts automatically
              </div>
            </div>
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-4 space-y-1.5">
              <div className="text-xs text-[var(--color-text-muted)]">Database Compatibility</div>
              <div className="text-xs text-[var(--color-text-secondary)] space-y-1">
                {manifest.databaseCompatibility.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <GitBranch className="w-4 h-4 text-[var(--color-action-primary)]" />
                Option A · GitHub Enterprise Server & Studio Source Control
              </div>
              <ol className="list-decimal pl-5 space-y-2 text-xs text-[var(--color-text-secondary)]">
                <li>Push this repository to your organization GitHub Enterprise Server (GHES) instance.</li>
                <li>Open ServiceNow Studio in your Sub-Prod instance and choose Import From Source Control pointing to the repository branch and subdirectory <span className="font-mono">servicenow-plugin</span>.</li>
                <li>Or run the bundled GHES workflow <span className="font-mono">.github/workflows/servicenow-fluent-ghes.yml</span> using <span className="font-mono">now-sdk build</span> and <span className="font-mono">now-sdk install</span>.</li>
              </ol>
            </div>

            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Download className="w-4 h-4 text-[var(--color-action-primary)]" />
                Option B · Click-and-Install Retrieved Update Set XML
              </div>
              <ol className="list-decimal pl-5 space-y-2 text-xs text-[var(--color-text-secondary)]">
                <li>Click Download Update Set XML above to generate <span className="font-mono">x_1900530_ci_compa_update_set.xml</span> from live plugin artifacts.</li>
                <li>In ServiceNow, navigate to System Update Sets &gt; Retrieved Update Sets &gt; Import Update Set from XML.</li>
                <li>Preview and Commit the update set; Assessment Mode defaults to <span className="font-mono">true</span> and all CMDB writes stay locked through IRE until explicitly enabled.</li>
              </ol>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center gap-2 text-sm font-semibold">
              <FileCode2 className="w-4 h-4 text-[var(--color-action-primary)]" />
              Packaged Native Fluent Artifacts ({manifest.files.length})
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--color-border)] text-[var(--color-text-muted)]">
                <tr>
                  <th className="py-2 px-4 font-medium">Source Path (servicenow-plugin/)</th>
                  <th className="py-2 px-4 font-medium text-right">Size (Bytes)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {manifest.files.map((file) => (
                  <tr key={file.path} className="hover:bg-[var(--color-bg-subtle)]/40">
                    <td className="py-2 px-4 font-mono">{file.path}</td>
                    <td className="py-2 px-4 text-right tabular-nums text-[var(--color-text-secondary)]">
                      {file.sizeBytes.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
