-- Reverts 005. Without the table no instance has consent, so every benchmark stops pooling.
SET ROLE ci_compass_owner;
DROP TABLE IF EXISTS benchmark_consent;
RESET ROLE;
