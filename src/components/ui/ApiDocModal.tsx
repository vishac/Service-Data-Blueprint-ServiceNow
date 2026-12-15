import React, { useState } from 'react';
import {
  X,
  FileCode,
  Copy,
  Check,
  Globe,
  Radio,
  Terminal,
  Database,
} from 'lucide-react';

interface ApiDocModalProps {
  onClose: () => void;
}

export const ApiDocModal: React.FC<ApiDocModalProps> = ({ onClose }) => {
  const [activeTab, setActiveTab] = useState<'rest' | 'websocket' | 'sdk' | 'csdm_schema'>('rest');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="apidoc-modal-title"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="ui-surface rounded-2xl w-full max-w-4xl max-h-[calc(100dvh-2rem-var(--demo-banner-h,0px))] flex flex-col overflow-hidden text-xs">
        {/* Header */}
        <div className="p-4 border-b border-[var(--color-border-default)] flex items-center justify-between bg-[var(--color-bg-surface-raised)]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[var(--color-info-bg)] border border-[var(--color-border-strong)] text-[var(--color-info-text)]">
              <FileCode className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="apidoc-modal-title"
                className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2 flex-wrap"
              >
                Enterprise Integration &amp; API Portal
                <span className="bg-[var(--color-info-bg)] text-[var(--color-info-text)] px-2 py-0.5 rounded font-mono text-[10px]">
                  REST &amp; WebSocket Specs
                </span>
              </h2>
              <p className="text-[var(--color-text-secondary)] text-[11px]">
                Integrate ServiceNow, Dynatrace, Datadog, AWS Config and CI/CD pipelines directly into CSDM 5.0.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close API Documentation"
            className="ui-btn-secondary p-1.5 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 bg-[var(--color-bg-subtle)] border-b border-[var(--color-border-default)]">
          <button
            type="button"
            onClick={() => setActiveTab('rest')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition cursor-pointer ${
              activeTab === 'rest'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>REST API Endpoints</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('websocket')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition cursor-pointer ${
              activeTab === 'websocket'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>WebSocket Protocol</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('sdk')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition cursor-pointer ${
              activeTab === 'sdk'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>cURL &amp; Code Samples</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('csdm_schema')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition cursor-pointer ${
              activeTab === 'csdm_schema'
                ? 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border border-[var(--color-action-primary)] font-semibold'
                : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>CSDM 5.0 Data Contract</span>
          </button>
        </div>

        {/* Tab Contents */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'rest' && (
            <div className="space-y-4">
              <div className="text-[var(--color-text-secondary)] leading-relaxed">
                The CMDB CSDM 5.0 REST API provides programmatic endpoints to ingest, query and mutate configuration items, relationship topologies and automated blast radius calculations.
              </div>

              <div className="ui-surface rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="bg-[var(--color-success-bg)] text-[var(--color-success-text)] font-mono font-bold px-2 py-0.5 rounded text-[11px]">
                      GET
                    </span>
                    <span className="font-mono text-[var(--color-text-primary)] font-semibold text-xs">
                      /api/v1/cmdb/cis
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--color-text-secondary)]">
                    List all CIs with live metrics
                  </span>
                </div>
                <p className="text-[var(--color-text-secondary)] mb-3 text-[11px]">
                  Returns the complete inventory of enterprise Configuration Items across all 5 CSDM domains.
                </p>
                <pre className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 font-mono text-[11px] text-[var(--color-text-primary)] overflow-x-auto">
                  {`// Response snippet (200 OK)
{
  "success": true,
  "count": 0,
  "data": [
    {
      "id": "sn-<sys_id>",
      "name": "<ci_name>",
      "domain": "design",
      "tier": 2,
      "ciClass": "cmdb_ci_business_app",
      "status": "operational",
      "dataSource": "servicenow_pdi"
    }
  ]
}`}
                </pre>
              </div>

              <div className="ui-surface rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="bg-[var(--color-success-bg)] text-[var(--color-success-text)] font-mono font-bold px-2 py-0.5 rounded text-[11px]">
                      GET
                    </span>
                    <span className="font-mono text-[var(--color-text-primary)] font-semibold text-xs">
                      /api/v1/blast-radius/:ciId
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--color-text-secondary)]">
                    Calculate Dependency Exposure
                  </span>
                </div>
                <p className="text-[var(--color-text-secondary)] mb-3 text-[11px]">
                  Performs a deterministic graph traversal from the target CI along cmdb_rel_ci to discover upstream impacted services and correlated ITSM/ITOM records.
                </p>
                <pre className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 font-mono text-[11px] text-[var(--color-text-primary)] overflow-x-auto">
                  {`{
  "success": true,
  "data": {
    "rootCiId": "sn-<sys_id>",
    "upstreamImpact": {
      "businessServices": [ ... ],
      "totalUsersAffected": null
    },
    "activeIncidents": [ ... ],
    "affectedCisCount": 0,
    "maxCascadeDepth": 0
  }
}`}
                </pre>
              </div>

              <div className="ui-surface rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] font-mono font-bold px-2 py-0.5 rounded text-[11px]">
                      PATCH
                    </span>
                    <span className="font-mono text-[var(--color-text-primary)] font-semibold text-xs">
                      /api/v1/cmdb/cis/:id
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--color-text-secondary)]">Update CI Attributes</span>
                </div>
                <p className="text-[var(--color-text-secondary)] text-[11px]">
                  Updates CI lifecycle status, ownership, or attributes and automatically broadcasts changes over WebSockets.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'websocket' && (
            <div className="space-y-4">
              <div className="text-[var(--color-text-secondary)] leading-relaxed">
                Connect via <code className="text-[#0a76db] dark:text-[#6fb5f7] font-mono">ws://&lt;host&gt;/ws</code> for low-latency, bidirectional telemetry sync.
              </div>

              <div className="ui-surface rounded-xl p-4 space-y-2">
                <div className="font-semibold text-[var(--color-text-primary)] text-xs flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[var(--color-action-primary)]" />
                  Message Type: <code className="text-[#0a76db] dark:text-[#6fb5f7]">INIT_STATE</code> (Server → Client)
                </div>
                <p className="text-[var(--color-text-secondary)] text-[11px]">
                  Emitted immediately upon client connection with complete authoritative CMDB graph.
                </p>
              </div>

              <div className="ui-surface rounded-xl p-4 space-y-3">
                <div className="font-semibold text-[var(--color-text-primary)] text-xs flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#0a76db] dark:bg-[#6fb5f7]" />
                  Message Type: <code className="text-[#0a76db] dark:text-[#6fb5f7]">TELEMETRY_UPDATE</code> (Every 2.5s)
                </div>
                <p className="text-[var(--color-text-secondary)] text-[11px]">
                  Periodic telemetry broadcast with CPU, memory, latency and error rate delta updates.
                </p>
                <pre className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 font-mono text-[11px] text-[var(--color-text-primary)] overflow-x-auto">
                  {`{
  "type": "TELEMETRY_UPDATE",
  "payload": {
    "cis": [
      { "id": "<ci_id>", "metrics": { "cpuUsage": 0, "latencyMs": 0 }, "status": "operational" }
    ],
    "chaosActive": false
  },
  "timestamp": "<iso_timestamp>"
}`}
                </pre>
              </div>

              <div className="ui-surface rounded-xl p-4 space-y-2">
                <div className="font-semibold text-[var(--color-text-primary)] text-xs flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-red-600 dark:bg-red-400" />
                  Message Type: <code className="text-[#0a76db] dark:text-[#6fb5f7]">TRIGGER_CHAOS</code> (Client → Server)
                </div>
                <p className="text-[var(--color-text-secondary)] text-[11px]">
                  Injected by SRE to test resilience and blast-radius telemetry propagation in real-time.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'sdk' && (
            <div className="space-y-4">
              <div className="ui-surface rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-[var(--color-text-primary)]">
                    cURL: Fetch CSDM Hierarchy
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        `curl -X GET "http://localhost:3000/api/v1/cmdb/cis" -H "Accept: application/json"`,
                        'curl_get',
                      )
                    }
                    className="ui-btn-secondary flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer"
                  >
                    {copiedKey === 'curl_get' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'curl_get' ? 'Copied!' : 'Copy cURL'}</span>
                  </button>
                </div>
                <pre className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 font-mono text-[11px] text-[#0a76db] dark:text-[#6fb5f7] overflow-x-auto">
                  {`curl -X GET "http://localhost:3000/api/v1/cmdb/cis" \\
  -H "Accept: application/json"`}
                </pre>
              </div>

              <div className="ui-surface rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-[var(--color-text-primary)]">
                    Node.js: Real-Time WebSocket Telemetry Subscriber
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        `import WebSocket from 'ws';\n\nconst ws = new WebSocket('ws://localhost:3000/ws');\nws.on('message', (data) => {\n  const msg = JSON.parse(data);\n  if (msg.type === 'TELEMETRY_UPDATE') {\n    console.log('Live Telemetry:', msg.payload);\n  }\n});`,
                        'node_ws',
                      )
                    }
                    className="ui-btn-secondary flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer"
                  >
                    {copiedKey === 'node_ws' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'node_ws' ? 'Copied!' : 'Copy Code'}</span>
                  </button>
                </div>
                <pre className="bg-[var(--color-bg-subtle)] border border-[var(--color-border-default)] rounded-lg p-3 font-mono text-[11px] text-[var(--color-action-primary)] overflow-x-auto">
                  {`import WebSocket from 'ws';

const ws = new WebSocket('ws://localhost:3000/ws');

ws.on('open', () => console.log('Connected to CSDM 5.0 live feed'));
ws.on('message', (data) => {
  const msg = JSON.parse(data.toString());
  if (msg.type === 'TELEMETRY_UPDATE') {
    console.log('Received real-time metrics delta:', msg.payload);
  }
});`}
                </pre>
              </div>
            </div>
          )}

          {activeTab === 'csdm_schema' && (
            <div className="space-y-3">
              <div className="text-[var(--color-text-secondary)] leading-relaxed mb-2">
                CSDM 5.0 enforces a standardized multi-layer architecture connecting strategy to physical infrastructure:
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="ui-surface p-3 rounded-xl !border-[#0a76db]/50">
                  <div className="text-[#0a76db] dark:text-[#6fb5f7] font-bold mb-1">
                    Tier 1: Sell / Consume
                  </div>
                  <div className="text-[var(--color-text-secondary)] text-[11px]">
                    Customer &amp; Business Services, Portfolios and Business Service Offerings (SLAs).
                  </div>
                </div>

                <div className="ui-surface p-3 rounded-xl !border-teal-600/50">
                  <div className="text-teal-800 dark:text-teal-300 font-bold mb-1">
                    Tier 2: Design
                  </div>
                  <div className="text-[var(--color-text-secondary)] text-[11px]">
                    Logical enterprise architecture: Business Applications, Application Models and Information Objects.
                  </div>
                </div>

                <div className="ui-surface p-3 rounded-xl !border-[#0284c7]/50">
                  <div className="text-[#0284c7] dark:text-[#6fb5f7] font-bold mb-1">
                    Tier 3: Manage Technical Services
                  </div>
                  <div className="text-[var(--color-text-secondary)] text-[11px]">
                    Application Services (Environment instances: Prod, Staging, QA), Technical Services and Dynamic CI Groups.
                  </div>
                </div>

                <div className="ui-surface p-3 rounded-xl !border-[var(--color-action-primary)]/50">
                  <div className="text-[var(--color-action-primary)] font-bold mb-1">
                    Tier 4: Operate
                  </div>
                  <div className="text-[var(--color-text-secondary)] text-[11px]">
                    Production infrastructure: Kubernetes Clusters, Microservices, Databases, API Gateways, Load Balancers and VMs.
                  </div>
                </div>

                <div className="ui-surface p-3 rounded-xl !border-amber-600/50 md:col-span-2">
                  <div className="text-amber-700 dark:text-amber-400 font-bold mb-1">
                    Tier 5: Foundation
                  </div>
                  <div className="text-[var(--color-text-secondary)] text-[11px]">
                    Base foundational records: Cloud Regions, Datacenters, Transit Gateways, Support Groups and Companies.
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
