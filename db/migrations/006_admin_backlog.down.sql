-- Reverts 006. Drops the admin product backlog and its seed marker (all backlog items are lost).
SET ROLE ci_compass_owner;
DROP TABLE IF EXISTS admin_backlog_meta;
DROP TABLE IF EXISTS admin_backlog;
RESET ROLE;
