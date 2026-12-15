-- Revert 007_multi_instance_trends_compliance
SET ROLE ci_compass_owner;

DROP VIEW IF EXISTS kpi_trends_monthly;
DROP VIEW IF EXISTS kpi_trends_weekly;
DROP VIEW IF EXISTS kpi_trends_daily;

DROP TABLE IF EXISTS learning_best_practices;
DROP TABLE IF EXISTS gdpr_retention_policies;
DROP TABLE IF EXISTS ai_human_decisions;
DROP TABLE IF EXISTS ai_debate_sessions;
DROP TABLE IF EXISTS remediation_workflows;
DROP TABLE IF EXISTS gap_findings;
DROP TABLE IF EXISTS kpi_snapshots;
DROP TABLE IF EXISTS scan_runs;
DROP TABLE IF EXISTS servicenow_instances;

RESET ROLE;
