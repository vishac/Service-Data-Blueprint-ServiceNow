# CI Compass Engineering & Style Rules

1. **No Comma Before "and"**: Never place a comma before the word `and` in any UI copy, markdown document, test description or code comment. Write lists cleanly as `A, B and C`.
2. **Product Name & Theme**: Keep the application name strictly **CI Compass** and preserve the existing color tokens. Provide Light (`bright`) and Dark themes only (no redundant System theme mode).
3. **Provider-Neutral Code & UI**: Keep external AI model calls isolated inside the server AI gateway module (`src/server/aiGateway.ts`) and never display vendor or platform names in UI labels, logs, HTTP headers, docs or comments.
4. **Human-Readable Modularity**: Keep components, routes and service modules small, cohesive and plainly named (aim for under 400 lines per module) with shallow helpers and clear error messages.
5. **Verification**: After any change, verify TypeScript compilation, unit tests and integration tests sequentially and restart the dev server when server routes change.

<!-- SN-SCRIPTSYNC:BEGIN instructionsSchemaVersion=41 -->
<!-- apiVersion: 41 -->
<!-- Managed by the sn-scriptsync VS Code extension and refreshed automatically.
     This is only a small pointer to agentinstructions.md so this file stays tiny.
     Add your own notes OUTSIDE these markers — they are preserved across updates. -->

## ServiceNow Script Sync (sn-scriptsync)

This workspace uses the **sn-scriptsync** VS Code extension to sync ServiceNow
artifacts with local files and exposes a local HTTP Agent API for AI tools.

The full ServiceNow conventions, the Agent API reference, and the on-demand
skills live in [`agentinstructions.md`](agentinstructions.md). Read it before
working with ServiceNow artifacts or calling the Agent API.

@agentinstructions.md

<!-- SN-SCRIPTSYNC:END -->
