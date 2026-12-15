-- Reverts 002: drops the ServiceNow write switch table. Writes fall back to the default (on).
SET ROLE ci_compass_owner;
DROP TABLE IF EXISTS servicenow_write_settings;
RESET ROLE;
