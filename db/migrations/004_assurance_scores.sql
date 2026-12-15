-- 004: score records saved after each ServiceNow scan (src/server/assuranceScores.ts).
-- Each doc holds counts and percentages only: no CI names, ids or owners from a client CMDB.
-- Global like the PDI connection itself (one connected instance per app today): no RLS.
-- Insert + select only: score history is evidence and is never edited.
SET ROLE ci_compass_owner;

CREATE TABLE assurance_scores (
  id text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assurance_scores_ord_idx ON assurance_scores (ord);
CREATE INDEX assurance_scores_instance_idx ON assurance_scores ((doc->>'instance'), (doc->>'takenAt'));

GRANT SELECT, INSERT ON assurance_scores TO ci_compass_app;

RESET ROLE;
