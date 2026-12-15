# Engagement portfolio (Engagements > Portfolio Overview)

An internal, strategic view of every customer and project a delivery lead may see, with PDF and
Excel downloads built on the server from the same data. Not for clients.

## Who sees it

| Role | Page | PDF / Excel | Scope |
|---|---|---|---|
| Administrator | yes | yes | every project |
| Project manager | yes | yes | projects they manage, created or are a member of (same rule as `GET /projects`) |
| CMDB consultant, viewer | no (menu entry hidden, page shows a notice) | no (403) | – |

Checked on the server (`canViewPortfolio`, `src/server/portfolio.ts`). On PostgreSQL, row-level
security already limits the request to the caller's tenants; the route narrows that to projects.

## Design: 60 seconds versus a deep dive

A managing director or delivery head opens this page to answer four questions fast: *Where is it
going wrong? Is anyone hiding it? What do I have to decide? Who is overloaded?* The page is ordered
for that.

**60-second read (Overview tab)**

1. Seven headline tiles: engagements, red/amber/green, **status gaps**, critical + high risks,
   overdue milestones, sprints behind plan, overdue actions. Each tile opens its detail tab.
2. **Engagement status, worst first.** Two status columns on purpose:
   - *Reported* is the project manager's own RAG (`projects.health`).
   - *Signals* is computed from the plan (rules below), with the reasons written out.
   A row where reported is better than signals is bold and tinted. That gap ("green on the
   outside, red inside") is the single most useful thing leadership can see and a single
   blended RAG would hide it.
3. **Decisions needed**, from the data: critical risks with no mitigation started, reported green
   while signals are red, projects past their end date, charters waiting for sign-off, projects on hold.
4. **Top 5 risks** across all engagements.
5. **Delivery timeline**: one bar per engagement, milestones as diamonds, today as a dashed line.

**Deep dive (the other tabs)**

- *Customer reports*: one service report per customer (summary sentence, tiles, each engagement
  with reported vs signals, plan, sprint and risk/action counts, next milestones).
- *Risks*: 5x5 likelihood x impact heat grid and the ranked register across engagements, filterable by band.
- *Milestones & timeline*: overdue, coming up, completed.
- *Scrum & Kanban*: per engagement, active sprint done-points vs elapsed time, story counts per board column.
- *Team & blockers*: load per person (projects, open stories and points, overdue items, risks owned)
  and every overdue milestone, action and story.

Every row has drill-down buttons (Project, Risks, Board, Plan) that open that project's own
workspace page. Filters (customer, status, RAG, demo on/off) apply to the page and to both downloads.

## Signal rules (`src/services/portfolioReport.ts`, `RULES`)

Only for open engagements (planning, active, on hold).

- **Red**: past target end date; a milestone more than 14 days late; an open critical risk (score 20+).
- **Amber**: a milestone overdue (up to 14 days) or marked at risk; an open high risk (12-19); an
  overdue action or story; the active sprint is behind (elapsed time leads done points by 25+
  percentage points); an active project whose charter is not approved.
- **Green**: none of the above.
- Overall = the worse of reported and signals. Risk score = likelihood x impact (1-25).

## Data rules

- Only records in the app database, or figures computed from them. No benchmark pool, no CMDB
  scores from other clients, no estimates.
- Not tracked and said so on the page and in both files: actual spend, contractual SLAs and
  incident service levels, team capacity/hours, trend over time. The "service report" is a
  delivery service report.
- Budget appears only as entered on the project, never summed into a headline.
- Demo records keep their `[Demo]` name and a Demo label/column. When demo sign-in is on the page
  says records may be fictional sample data.

## Downloads

`GET /api/v1/portfolio/export?format=pdf|xlsx&status=&customerId=&rag=&includeDemo=`

- **PDF** (A4 landscape): executive summary (tiles, status table, decisions, top risks, timeline,
  not-tracked note), one page per customer, full risk report, delivery detail (sprint/Kanban
  snapshot, blockers, team load).
- **Excel**: Portfolio summary, Engagements, Risk register, Milestones, Sprint & Kanban,
  Decisions, Blockers & overdue, Team load, Customer service and one sheet per customer.
- Every PDF page and every sheet: "Generated <UTC time> by <name (email)> · Internal – not for
  client distribution" (sheet row 3 and the print footer).
- Each download writes an audit entry `PORTFOLIO_EXPORTED` (format, filters, counts, size).
  Refused requests write nothing.

## Project workspace only for a selected project

The 4-phase project navigation (Project Setup, CMDB & Risk Analysis, Planning & Improve,
Compliance & Sign-off) appears only after a project is picked and its data has loaded. Before
that and after "Back to Workspace", the sidebar shows the workspace menu only.

The address bar follows the screen (`src/services/navRoute.ts`):

- `#/w/<view>` for workspace pages, `#/p/<projectId>/<view>` for a project page.
- The sign-in token is kept in memory, so a reload asks for sign-in again and then returns to
  the page in the address bar, including the selected project.
- A link to a project the user may not open, or to a project page with no project, lands on the
  portfolio (Home for roles without it) with a notice. No empty project shell is ever shown.
- If a project disappears while open (deleted, access removed), its workspace closes.

## Tests

- `tests/portfolio.test.ts`: roll-up rules, filters, ranking, decisions, team load, permissions
  matrix, route guard; generates the PDF and the workbook and reads them back (pdf-parse, exceljs).
- `tests/api.integration.test.ts` (portfolio test): 401/403 for anonymous, consultant and viewer;
  PM scope equals `GET /projects`; nothing from an out-of-scope project appears in JSON or PDF;
  filters honoured in Excel; audit entries.
