-- 007: Multi-instance ServiceNow registry, normalized scan provenance, daily/weekly/monthly
-- KPI trend snapshots, gap remediation workflows, EU AI Act multi-agent debate & human
-- oversight tables, GDPR retention metadata, and Brazil/CSDM 4->5->6+ continuous learning.
--
-- Designed for Azure Database for PostgreSQL 16 Flexible Server with tenant Row-Level Security.
SET ROLE ci_compass_owner;

-- 1. Registered ServiceNow Instances (multi-instance per tenant, zero plaintext secrets in DB)
CREATE TABLE servicenow_instances (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  instance_host   text GENERATED ALWAYS AS (lower(COALESCE(doc->>'instanceHost', ''))) STORED,
  release_family  text GENERATED ALWAYS AS (COALESCE(doc->>'releaseFamily', 'Unknown')) STORED,
  csdm_version    text GENERATED ALWAYS AS (COALESCE(doc->>'csdmVersion', 'csdm5')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT servicenow_instances_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT servicenow_instances_tenant_id_uq UNIQUE (tenant_id, id)
);
CREATE INDEX servicenow_instances_tenant_idx ON servicenow_instances (tenant_id, instance_host);

-- 2. Immutable Scan Runs (DORA / NIS2 provenance & SHA-256 evidence digest)
CREATE TABLE scan_runs (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  scan_mode       text GENERATED ALWAYS AS (COALESCE(doc->>'scanMode', 'cached_scan')) STORED,
  assessment_mode boolean GENERATED ALWAYS AS (COALESCE(doc->>'assessmentMode', 'false') = 'true') STORED,
  evidence_digest text GENERATED ALWAYS AS (doc->>'evidenceDigestSha256') STORED,
  completed_iso   text GENERATED ALWAYS AS (COALESCE(doc->>'completedAt', '')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scan_runs_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT scan_runs_instance_fk FOREIGN KEY (tenant_id, instance_id)
    REFERENCES servicenow_instances (tenant_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT scan_runs_tenant_id_uq UNIQUE (tenant_id, id)
);
CREATE INDEX scan_runs_instance_time_idx ON scan_runs (tenant_id, project_id, instance_id, completed_iso DESC);

-- 3. Normalized KPI Snapshots for Daily / Weekly / Monthly Trends (append-only evidence)
CREATE TABLE kpi_snapshots (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  scan_run_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'scanRunId', '')) STORED,
  kpi_id          text GENERATED ALWAYS AS (COALESCE(doc->>'kpiId', '')) STORED,
  tier            text GENERATED ALWAYS AS (COALESCE(doc->>'tier', '')) STORED,
  kind            text GENERATED ALWAYS AS (COALESCE(doc->>'kind', 'actual')) STORED,
  score_value     double precision GENERATED ALWAYS AS (NULLIF(doc->>'value', '')::double precision) STORED,
  recorded_iso    text GENERATED ALWAYS AS (COALESCE(doc->>'recordedAt', '')) STORED,
  period_day      text GENERATED ALWAYS AS (substr(COALESCE(doc->>'recordedAt', ''), 1, 10)) STORED,
  period_week     text GENERATED ALWAYS AS (COALESCE(doc->>'periodWeek', substr(COALESCE(doc->>'recordedAt', ''), 1, 10))) STORED,
  period_month    text GENERATED ALWAYS AS (substr(COALESCE(doc->>'recordedAt', ''), 1, 7)) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kpi_snapshots_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT kpi_snapshots_scan_fk FOREIGN KEY (tenant_id, scan_run_id)
    REFERENCES scan_runs (tenant_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX kpi_snapshots_trends_idx ON kpi_snapshots (tenant_id, project_id, instance_id, kpi_id, period_day DESC);
CREATE INDEX kpi_snapshots_weekly_idx ON kpi_snapshots (tenant_id, project_id, instance_id, kpi_id, period_week DESC);
CREATE INDEX kpi_snapshots_monthly_idx ON kpi_snapshots (tenant_id, project_id, instance_id, kpi_id, period_month DESC);

-- Daily / Weekly / Monthly Trend Views (security_invoker preserves caller RLS)
CREATE VIEW kpi_trends_daily WITH (security_invoker = true) AS
SELECT
  tenant_id,
  project_id,
  instance_id,
  kpi_id,
  tier,
  kind,
  period_day AS period_start,
  round(avg(score_value)::numeric, 2) AS avg_score,
  min(score_value) AS min_score,
  max(score_value) AS max_score,
  count(*) AS sample_count
FROM kpi_snapshots
WHERE score_value IS NOT NULL AND period_day <> ''
GROUP BY tenant_id, project_id, instance_id, kpi_id, tier, kind, period_day;

CREATE VIEW kpi_trends_weekly WITH (security_invoker = true) AS
SELECT
  tenant_id,
  project_id,
  instance_id,
  kpi_id,
  tier,
  kind,
  period_week AS period_start,
  round(avg(score_value)::numeric, 2) AS avg_score,
  min(score_value) AS min_score,
  max(score_value) AS max_score,
  count(*) AS sample_count
FROM kpi_snapshots
WHERE score_value IS NOT NULL AND period_week <> ''
GROUP BY tenant_id, project_id, instance_id, kpi_id, tier, kind, period_week;

CREATE VIEW kpi_trends_monthly WITH (security_invoker = true) AS
SELECT
  tenant_id,
  project_id,
  instance_id,
  kpi_id,
  tier,
  kind,
  period_month AS period_start,
  round(avg(score_value)::numeric, 2) AS avg_score,
  min(score_value) AS min_score,
  max(score_value) AS max_score,
  count(*) AS sample_count
FROM kpi_snapshots
WHERE score_value IS NOT NULL AND period_month <> ''
GROUP BY tenant_id, project_id, instance_id, kpi_id, tier, kind, period_month;

-- 4. Detected Gaps & Remediation Workflows
CREATE TABLE gap_findings (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  scan_run_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'scanRunId', '')) STORED,
  gap_code        text GENERATED ALWAYS AS (COALESCE(doc->>'gapCode', '')) STORED,
  severity        text GENERATED ALWAYS AS (COALESCE(doc->>'severity', 'medium')) STORED,
  status          text GENERATED ALWAYS AS (COALESCE(doc->>'status', 'open')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gap_findings_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT gap_findings_scan_fk FOREIGN KEY (tenant_id, scan_run_id)
    REFERENCES scan_runs (tenant_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT gap_findings_tenant_id_uq UNIQUE (tenant_id, id)
);
CREATE INDEX gap_findings_instance_idx ON gap_findings (tenant_id, project_id, instance_id, status);

CREATE TABLE remediation_workflows (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  gap_finding_id  text NULL GENERATED ALWAYS AS (NULLIF(doc->>'gapFindingId', '')) STORED,
  workflow_type   text GENERATED ALWAYS AS (COALESCE(doc->>'workflowType', '')) STORED,
  target_system   text GENERATED ALWAYS AS (COALESCE(doc->>'targetSystem', 'in_app_sdlc')) STORED,
  status          text GENERATED ALWAYS AS (COALESCE(doc->>'status', 'draft')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT remediation_workflows_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT remediation_workflows_gap_fk FOREIGN KEY (tenant_id, gap_finding_id)
    REFERENCES gap_findings (tenant_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX remediation_workflows_tenant_idx ON remediation_workflows (tenant_id, instance_id, status);

-- 5. EU AI Act Art. 12 & 14: Multi-Agent Debate Sessions & Human Oversight Decisions
CREATE TABLE ai_debate_sessions (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  model_id        text GENERATED ALWAYS AS (COALESCE(doc->>'modelId', 'deterministic')) STORED,
  debate_mode     text GENERATED ALWAYS AS (COALESCE(doc->>'mode', 'deterministic')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_debate_sessions_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT ai_debate_sessions_tenant_id_uq UNIQUE (tenant_id, id)
);
CREATE INDEX ai_debate_sessions_tenant_idx ON ai_debate_sessions (tenant_id, project_id, created_at DESC);

CREATE TABLE ai_human_decisions (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL,
  debate_session_id   text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'debateSessionId', '')) STORED,
  decision            text GENERATED ALWAYS AS (COALESCE(doc->>'decision', 'pending')) STORED,
  doc                 jsonb NOT NULL,
  ord                 double precision NOT NULL DEFAULT 0,
  version             integer NOT NULL DEFAULT 1,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_human_decisions_debate_fk FOREIGN KEY (tenant_id, debate_session_id)
    REFERENCES ai_debate_sessions (tenant_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX ai_human_decisions_tenant_idx ON ai_human_decisions (tenant_id, debate_session_id);

-- 6. GDPR Retention & Data Minimization Policies (per tenant)
CREATE TABLE gdpr_retention_policies (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gdpr_retention_tenant_idx ON gdpr_retention_policies (tenant_id);

-- 7. Continuous Learning Registry (Global CSDM 4/5/6+ & Brazil best-practice deltas)
CREATE TABLE learning_best_practices (
  id              text PRIMARY KEY,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON learning_best_practices TO ci_compass_app;

-- Row-Level Security for all tenant-scoped tables
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'servicenow_instances',
    'scan_runs',
    'kpi_snapshots',
    'gap_findings',
    'remediation_workflows',
    'ai_debate_sessions',
    'ai_human_decisions',
    'gdpr_retention_policies'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO ci_compass_app
         USING (tenant_id = ANY (app_current_tenants()))
         WITH CHECK (tenant_id = ANY (app_current_tenants()))', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON servicenow_instances, gap_findings, remediation_workflows, gdpr_retention_policies TO ci_compass_app;
GRANT SELECT, INSERT ON scan_runs, kpi_snapshots, ai_debate_sessions, ai_human_decisions TO ci_compass_app;
GRANT SELECT ON kpi_trends_daily, kpi_trends_weekly, kpi_trends_monthly TO ci_compass_app;

RESET ROLE;
