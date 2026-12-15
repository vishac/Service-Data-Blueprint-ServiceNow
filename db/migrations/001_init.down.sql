-- Reverts 001_init: drops every table and function it created, in the current schema.
-- DESTROYS ALL APPLICATION DATA. Take a backup first (docs/RUNBOOK.md, section 8).
-- The roles ci_compass_owner / ci_compass_app are left in place: they are server-wide and may
-- be used by other databases or schemas on the same server.
SET ROLE ci_compass_owner;
DROP TABLE IF EXISTS
  customer_scenarios, customer_table_exceptions,
  cmdb_snapshots, action_plans, project_risks, stories, sprints, project_milestones,
  project_charters, project_members, projects, customers,
  audit_logs, governance_review_decisions, azure_environment_config, access_requests, users
  CASCADE;
DROP FUNCTION IF EXISTS app_tenants_for_user(text);
DROP FUNCTION IF EXISTS app_current_tenants();
RESET ROLE;
