# Customers and projects: delete, archive, copy, demo data, saved Value & ROI and CI edits

Everything here writes only to CI Compass's own database. Nothing calls ServiceNow.

## Archive and delete

- **Archive**: set a project's status to *Archived* in its edit form (autosaved). Archived projects are hidden from the
  project list until "Show archived projects" is ticked. Customers already had an *archived* status.
- **Delete** (trash icon on a customer card or project row):
  - Allowed for an administrator or the person who created the record (`createdBy`). Others get 403.
  - The dialog lists what will be removed (projects, team members, charters, milestones, sprints, stories, risks,
    actions, snapshots, Value & ROI cases, scenarios, exception requests, CI edits).
  - The user must type the record's code; the server checks it again (`confirmCode`, 400 otherwise).
  - Deleting a customer deletes all its projects. Deleting a project keeps the customer's scenarios, exception
    requests and CI edits, unlinked from that project.
  - Audited as `CUSTOMER_DELETED` / `PROJECT_DELETED` with the codes and counts.
  - JSON store only: deleted ids are kept in `deleted_seed_ids`, so the start-up seed merge does not bring seed
    records back.
- API: `GET /api/v1/customers/:id/delete-impact`, `DELETE /api/v1/customers/:id` and the same for `/projects/:id`.

## Several projects per customer

A customer already could hold many projects, each with its own charter, goals, milestones, team and risks. The
customer card now has a **+** button that opens a new project for that customer.

## Copying plans and scenarios

- **Project plan** (copy icon on a project row): pick a source project and any of charter, milestones, sprints,
  stories, risks, action items. Copies are added; nothing in the target is removed (a copied charter replaces the
  charter text).
  - Not copied: sponsor, sign-off, assignees, sprint links, owners (set to the person copying), progress, statuses
    (reset), ServiceNow details.
  - Needs the `canManageSdlc` permission and access to both projects. A source the caller cannot see answers 404.
  - Audited as `PROJECT_PLAN_CLONED`. `POST /api/v1/projects/:id/clone {sourceProjectId, parts}`.
- **Scenarios** (copy icon on a customer card): pick scenarios from other customers the caller can see. Copies start
  as *planned*, unlinked from any project, with the primary service blank.
  `POST /api/v1/customers/:id/scenarios/clone {scenarioIds}`.

## Demo data removal and live telemetry

Synthetic demo data generators and demo loader endpoints have been removed from the platform.

- Connected live ServiceNow instances provide the single authoritative source of CMDB and CSDM telemetry.
- Zero-copy aggregate queries fetch live instance metrics without storing raw CMDB tables locally.
- Historical trend snapshots, scan runs and gap findings are automatically saved to PostgreSQL in production and local JSON storage in development.
- Fictional customers, synthetic budgets and mock metrics have been eliminated across all views.

## Value & ROI, saved per project

The page now has a project selector. Inputs load from and autosave to `project_value_cases` (one per project). A project with nothing saved starts empty. Browser localStorage is no longer used.

- Write: `canManageSdlc` or `canUpdateAssignedStories` and access to the project. Viewers see it read-only.
- Validation: currency is EUR only; numbers within range, percentages 0 to 100; unknown fields are refused.
- `GET/PUT /api/v1/projects/:id/value-case`. Audited as `VALUE_CASE_UPDATED`.

## CI inspector edits, saved per customer

Owner and criticality edits in the CI inspector drawer autosave to `ci_overrides`, one row per CI per customer (the
open project's customer) and are shown over the CI data whenever a project of that customer is open. With no
project open the attributes are read-only.

- Write: `canManageCmdbAndPdi` and access to the project.
- Validation: CI id `[A-Za-z0-9._:-]{1,128}`, owner up to 200 characters, criticality from the fixed list; unknown
  fields such as `customerId` are refused.
- `GET /api/v1/projects/:id/ci-overrides`, `PUT /api/v1/projects/:id/ci-overrides/:ciId`. Audited as
  `CI_OVERRIDE_SAVED`.
- The old in-memory `PATCH /api/v1/cmdb/cis/:id` used to copy the whole request body onto the shared CI. It now
  accepts only `owner` and `criticality` (400 otherwise) and is no longer used by the UI.

## Database

Migration `003_value_cases_ci_overrides` adds `project_value_cases` and `ci_overrides` with `tenant_id`, row-level
security and grants like the 001 tables (14 customer tables now). It has a `.down.sql`. Run
`node dist/db-migrate.cjs` before starting the new version where `DB_MIGRATE_ON_START=false`.

The PostgreSQL write path now runs deletes children-first: `ON DELETE CASCADE` fires immediately even on deferred
foreign keys, so deleting a parent before its children made the children's own versioned deletes report a false
conflict.
