-- Reverts 003_value_cases_ci_overrides. DESTROYS saved Value & ROI inputs and CI inspector edits.
SET ROLE ci_compass_owner;
DROP TABLE IF EXISTS ci_overrides, project_value_cases CASCADE;
RESET ROLE;
