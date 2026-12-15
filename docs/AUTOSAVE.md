# Form autosave

Every change to a form is saved to the database by itself. There is no Save, Cancel or Discard
button. Entering correct data is the user's responsibility. The server still checks every write.

## Forms that autosave

| Page | What saves | When a new record is created |
| --- | --- | --- |
| Overview & Charter | Charter fields | The charter always exists for a project |
| Planning & Timeline | Each milestone row, including the progress slider | When the title is filled in |
| Risk Register | Each risk row (title, category, L, I, status, mitigation) | When the title is filled in |
| Action Plan | Each action row | When the action text is filled in |
| Scrum / Kanban | Story modal, sprint modal | Story: title. Sprint: name |
| Customers & Projects | Customer, project and scenario modals | Customer: name and industry. Project: customer and name. Scenario: title and description |
| Azure & System Settings | All settings | The settings record always exists |

These are not autosaved, on purpose:

- Actions, not edits: sign-in, access requests, approvals, adding or removing a team member,
  table-exception requests, PDI connect/scan/provision. Each keeps its button.
- Story delete keeps its confirmation, because a delete cannot be undone.
- The CI inspector drawer edits the in-memory CMDB graph, not the app database and is out of scope.
- Value & ROI inputs are kept in the browser (localStorage), not the database.

## How it works

Client: `src/services/autosave.ts` (engine) and `src/components/ui/Autosave.tsx` (React hook,
status line, inline field errors).

- Saves start after a pause in typing (about 0.9 s). Only the changed fields are sent (PATCH).
- One save at a time per form, in order. Edits made during a save are sent right after it.
- A new record is created once with an `Idempotency-Key` header, then updated.
- Network errors, 5xx, 429 and storage conflicts (409 without a field) are retried after 1, 3, 8
  and 20 s. After that the status line shows the error and a Retry button and the edit stays in
  the form. It is sent again with the next edit or when the browser comes back online.
- Validation errors (400, or 409 naming a field, such as a code already in use) are shown under
  the field and are not retried until the value changes.
- Pending edits are sent at once when a form closes, the page or project changes, the tab is
  hidden or closed (keepalive requests) and before sign-out.
- Lists reload at most every 1.5 s while someone is typing.

Server: `src/server/autosaveSupport.ts`, used by `src/server/enterpriseRoutes.ts`.

- Each autosaved route has a field spec. Unknown fields are ignored. A wrong type or value is a
  400 with `field` and nothing is written.
- Creates with an `Idempotency-Key` that this user already used return the first record (200,
  `replayed: true`). The key is stored on the record, scoped to the user.
- Milestone, sprint, risk and action-plan updates now check that the caller is on the project.
  Consultants may only change a story's status; other story fields are refused with 403.
- Every create and update writes an audit entry with the names of the changed fields.
- The PostgreSQL storage layer's row-version check still returns 409 when two requests change the
  same row at once. Autosave retries that, since its writes are field-level.
- Autosave only calls the app's own `/api/v1` routes. None of them talk to ServiceNow; ServiceNow
  writes stay behind the separate PDI routes and their admin switch.

## Known limits

- An autosaved new record cannot be "cancelled". Risks, milestones, actions, sprints, customers,
  projects and scenarios have no delete endpoint yet.
- Two people editing the same field of the same record: the last save wins. Different fields do
  not overwrite each other.
- Autosave writes more audit entries than explicit saves did. The JSON store keeps the newest 500.
- When the 8-hour session ends, saves fail with "Your session has ended". Edits still on screen
  are not stored anywhere else.
