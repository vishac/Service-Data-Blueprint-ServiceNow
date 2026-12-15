#!/bin/sh
# Local only (docker-compose first start): the login the app runs as. It gets the
# ci_compass_app role, so it is subject to row-level security and cannot change the schema.
# On Azure the same grant is made to the app's managed identity: see docs/RUNBOOK.md.
set -eu
psql -v ON_ERROR_STOP=1 -v app_pw="${APP_DB_PASSWORD}" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE ci_compass_app NOLOGIN;
SELECT format('CREATE ROLE ci_compass_app_login LOGIN PASSWORD %L IN ROLE ci_compass_app', :'app_pw') \gexec
SQL
