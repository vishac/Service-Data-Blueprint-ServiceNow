# Product Backlog (Admin)

Admin > Product Backlog holds work items for CI Compass itself: features, bugs, risks, decisions
and research. It is stored in the app database, not in a file or a browser.

## What it does

- Fields: title, description, type (feature, bug, risk, decision, research), priority (critical,
  high, medium, low), status (backlog, next, in progress, blocked, done), owner, target quarter
  (`YYYY-Qn`), theme, tags, source label and https source link, created/updated time and user.
- Create, edit and delete. Every change saves on its own like the other forms (no Save or Discard):
  a new item is created once its title is filled in (POST with an `Idempotency-Key`, so a retry
  never duplicates it), later changes send only the changed fields (PATCH). Delete asks once.
- Status board with drag and drop between columns, or a status picker on each card.
- Search (title, description, owner, theme, tags, source, quarter), filters (type, priority,
  status, theme), sort (priority, target quarter, last updated, newest, title), group by status,
  theme or none.
- Export: CSV or JSON of the whole backlog from the server (audit-logged), or CSV of the filtered
  view. CSV cells that start with `=`, `+`, `-` or `@` get a leading `'` so a spreadsheet never
  runs them as a formula.

## Access and audit

- Server-side: every route needs a signed-in user whose role has `canManageBacklog` (admins
  only). Other roles get 403, anonymous callers 401. The menu entry is also hidden for them.
- Audit actions (entity type `admin_backlog`): `BACKLOG_SEEDED`, `BACKLOG_ITEM_CREATED`,
  `BACKLOG_ITEM_UPDATED` (changed field names and the status move), `BACKLOG_ITEM_DELETED`,
  `BACKLOG_EXPORTED`.
- Nothing in this feature calls ServiceNow.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/admin/backlog` | Items and seed marker; runs the one-time seed on first call |
| POST | `/api/v1/admin/backlog` | Create; `Idempotency-Key` header supported; `title` required |
| PATCH | `/api/v1/admin/backlog/:id` | Changed fields only; unknown fields are refused with 400 naming the field |
| DELETE | `/api/v1/admin/backlog/:id` | |
| GET | `/api/v1/admin/backlog/export?format=csv\|json` | Whole backlog |

## Storage

- Migration `006_admin_backlog` adds `admin_backlog` and `admin_backlog_meta` (with `.down.sql`).
  Run `node dist/db-migrate.cjs` first where `DB_MIGRATE_ON_START=false`.
- Both tables are **global**, like `servicenow_write_settings` and `benchmark_consent`: they hold
  product work items, never customer data, so they have no `tenant_id` and no row-level security.
  Access is enforced by the permission above. Row versions still apply, so two admins saving the
  same item at once get 409 for the second write instead of a silent overwrite.
- JSON store (local runs): collections `admin_backlog` and `admin_backlog_meta`.

## Seed

The first time an admin opens the page, the items in `src/server/backlogSeed.ts` are added once
and `admin_backlog_meta` records it. Deleted seed items never come back and changing the seed file
later does not change a database that was already seeded.

Every seed item comes from an existing project source and links to it: the product-strategy doc
(roadmap, risks, kill criteria), the three research docs (market gaps, ServiceNow strategy,
financial case), the docs in this repository, or an open item the owner already knew about. No
item, owner or figure was invented; owners are set only where the source says the item waits on
the product owner and quarters only where the strategy roadmap gives a date.
