# Microsoft Entra ID sign-in

CI Compass signs users in with Microsoft Entra ID using OpenID Connect, authorization code flow
with PKCE. The server validates the ID token (RS256 signature against the tenant's published keys,
issuer pinned to your tenant, audience = the app's client ID, expiry, nonce, `tid`), maps the
user's **app role** to a CI Compass role and refuses anyone without one. Users are matched on the
immutable Entra object ID (`oid`), never on email or UPN.

Code: `src/server/entraOidc.ts`. Tests: `tests/entraOidc.test.ts` (mocked tokens and token
endpoint) and the Entra cases in `tests/api.integration.test.ts`.

Nothing tenant-specific is in the repo. Every value below comes from app settings.

## 1. What changes for users and admins

| Before | Now |
|---|---|
| Type an email, enter a code the app itself issued | "Sign in with Microsoft" on Microsoft's page; MFA by your Conditional Access policy |
| Roles set in the app's admin console | Roles come from the Entra app role assignment, re-read at every sign-in |
| Anyone could submit an access request | With Entra on, the request form is closed; access = an app role assignment |
| Demo login on by default outside production | Demo login stays **on by default** in `development`, `test` and `staging` while the app is being tested (owner decision 2026-12-05). `DEMO_LOGIN=false` hides it. Never in `production` (also the default on App Service when `APP_ENV` is unset and for any unknown `APP_ENV`). It can run next to Entra while the tenant is being tested |
| Sessions: 8 h fixed | Sessions **slide**: 8 hours from the user's last activity (the app renews the token at most every 10 minutes while the user is active). Five minutes before the end, a pop-up says "Your session ends in m:ss", tells open forms to save (`ci-compass:flush-edits` event) and offers **Stay signed in**. A safety cap, `SESSION_ABSOLUTE_MAX_HOURS` (default **12**, `0` = no cap), forces a fresh sign-in after that long however active the user is. On expiry the API answers `401 SESSION_EXPIRED` and the UI returns to sign-in with the reason. Logout ends every renewed token of that sign-in. Same rules for Entra and demo |

A user suspended in the app's admin console stays blocked even with a valid Entra role. Removing an
Entra role assignment takes effect at the user's next sign-in, so with the default cap a removed
user can keep working for up to 12 hours (lower `SESSION_ABSOLUTE_MAX_HOURS` to shorten this).

### Demo roles while testing

Until the tenant and infrastructure are ready, the four seeded demo accounts (one per role:
admin, project_manager, cmdb_consultant, viewer) are listed on the login page by default in
every test setup:

| `APP_ENV` | `DEMO_LOGIN` unset | `DEMO_LOGIN=true` | `DEMO_LOGIN=false` |
|---|---|---|---|
| unset, local run (`NODE_ENV` not `production`) | **on** | on | off |
| unset, local production build (`NODE_ENV=production`) | off | on | off |
| `development` / `test` / `staging` (also on App Service) | **on**, next to Entra if configured | on | off |
| `production`, unset on App Service, or any unknown value | off | **off** | off |

The hosted test environment needs no setting: a deploy with tier `staging` sets `APP_ENV=staging`
and `DEMO_LOGIN=true` on the App Service itself (Azure OIDC login). To hide the demo roles on
staging, add the GitHub `staging` environment variable `DEMO_LOGIN=false` and redeploy.

Demo users go through the same permission matrix as Entra users, so tests exercise real RBAC.
While demo login is on: the server logs a warning at startup, writes `DEMO_LOGIN_ENABLED_AT_STARTUP`
to the audit log, every demo sign-in is audited as `DEMO_LOGIN_SUCCESS` and the login page and
every app page show a red banner that cannot be dismissed. Switching demo off ends existing demo
sessions immediately (their tokens are marked `demo`).

Seeded demo users (`*@ci-compass.local`) have fake object IDs and can never sign in through
Entra. Real users are created on first sign-in.

## 2. What you must do in Entra ID (cannot be done from the repo)

You need: Application Administrator (or Cloud Application Administrator) to register the app
and a Privileged Role Administrator or Global Administrator only if your tenant blocks user consent.

1. **Register the app.** Entra admin center -> Identity -> Applications -> App registrations ->
   New registration.
   - Name: `CI Compass` (any name).
   - Supported account types: **Accounts in this organizational directory only (single tenant)**.
     The server refuses `common` / `organizations`.
   - Redirect URI: platform **Web**, value `https://<your-app>.azurewebsites.net/api/v1/auth/microsoft/callback`
     (use your custom domain if you have one; it must equal `APP_URL` + that path exactly).
   - Record **Application (client) ID** and **Directory (tenant) ID** from the Overview page.
2. **Local testing redirect (optional).** Authentication -> Web -> Add URI
   `http://localhost:3000/api/v1/auth/microsoft/callback`. Leave "Access tokens" and "ID tokens"
   (implicit grant) **unchecked**: this app uses the code flow.
3. **Sign-out return address.** Authentication -> Web -> Add URI `https://<your-app>.azurewebsites.net/`.
   Sign-out sends users back there (`post_logout_redirect_uri`) and Entra only returns to
   registered URIs; without it users stay on Microsoft's "you signed out" page, which is harmless.
4. **App roles.** App roles -> Create app role, four times. Allowed member types: Users/Groups.

   | Display name | Value (must match exactly) | CI Compass role |
   |---|---|---|
   | CI Compass Admin | `CICompass.Admin` | admin |
   | CI Compass Project Manager | `CICompass.ProjectManager` | project_manager |
   | CI Compass Consultant | `CICompass.Consultant` | cmdb_consultant |
   | CI Compass Viewer | `CICompass.Viewer` | viewer |

   Different values are fine if you set `ENTRA_ROLE_MAP` (section 4).
5. **Require assignment.** Enterprise applications -> CI Compass -> Properties ->
   **Assignment required = Yes**. Without this, any user in the tenant can get a token for the app
   (they would still be refused by CI Compass for lacking a role, but Entra should stop them first).
6. **Assign people.** Enterprise applications -> CI Compass -> Users and groups -> Add user/group ->
   pick the role. Assigning a *group* to an app role needs Entra ID P1 or P2; on Free, assign users.
   If a user has several roles, the highest wins.
7. **API permissions / consent.** The app only asks for `openid profile email` (delegated, Microsoft
   Graph). A new registration lists `User.Read` by default; the app does not use it and you may
   remove it. If your tenant restricts user consent, press **Grant admin consent for <tenant>** under
   API permissions, otherwise the first sign-in shows a consent prompt or an admin-approval request
   (`AADSTS65001` / `AADSTS90094`).
8. **Optional claim `email`.** Token configuration -> Add optional claim -> ID -> `email`. Only for
   display; the app uses `preferred_username` when `email` is absent.
9. **MFA.** Create a Conditional Access policy that targets the CI Compass enterprise app and
   requires MFA (Entra ID P1). The app does not run its own second factor in Entra mode.
10. **Client credential, choose one:**
    - **A. Managed identity federated credential (preferred, no secret anywhere).**
      Create a **user-assigned** managed identity, attach it to the App Service (Identity ->
      User assigned). In the app registration: Certificates & secrets -> Federated credentials ->
      Add credential -> scenario **Managed Identity** -> select that identity. Set
      `ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID` to the identity's **client ID**.
      Microsoft documents this as GA; its examples are for app-only calls and Microsoft.Identity.Web
      uses the same mechanism for web sign-in. It has not been exercised against a live tenant from
      this repo: if the code redemption fails with an `AADSTS7002xx` error, use option B.
    - **B. Client secret in Key Vault.** Certificates & secrets -> New client secret (shortest
      expiry your policy allows and a calendar reminder to rotate). Put the value in Key Vault
      **only**, never in GitHub or app settings as plain text.

## 3. Azure side

1. **Key Vault**: create secrets `ci-compass-session-secret` (random, 64+ chars, e.g.
   `openssl rand -base64 48`) and, for option B, `ci-compass-entra-client-secret`.
2. **Key Vault access for the App Service**: give the App Service identity the
   *Key Vault Secrets User* role on the vault. If the app has only a user-assigned identity, set it
   as the Key Vault reference identity:
   `az webapp update -g <rg> -n <app> --set keyVaultReferenceIdentity=<uami resource id>`.
3. **App settings** (the deploy workflow sets these for you, see 3.4):

   | Setting | Value | Secret? |
   |---|---|---|
   | `NODE_ENV` | `production` | no |
   | `ENTRA_TENANT_ID` | Directory (tenant) ID GUID | no |
   | `ENTRA_CLIENT_ID` | Application (client) ID GUID | no |
   | `APP_URL` | `https://<your-app>.azurewebsites.net` (no trailing slash) | no |
   | `SESSION_SECRET` | `@Microsoft.KeyVault(SecretUri=https://<vault>.vault.azure.net/secrets/ci-compass-session-secret/)` | Key Vault ref |
   | `ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID` | user-assigned identity client ID (option A) | no |
   | `ENTRA_CLIENT_SECRET` | `@Microsoft.KeyVault(SecretUri=.../ci-compass-entra-client-secret/)` (option B only) | Key Vault ref |
   | `ENTRA_ROLE_MAP` | optional JSON, see section 4 | no |
   | `SESSION_ABSOLUTE_MAX_HOURS` | optional; default 12 (agreed 2026-12-05), `0` = no cap, minimum 8 | no |
   | `ENTRA_REDIRECT_URI` | optional; defaults to `APP_URL` + `/api/v1/auth/microsoft/callback` | no |
   | `ENTRA_AUTHORITY_HOST` | optional; default `https://login.microsoftonline.com` (sovereign clouds differ) | no |
   | `DEMO_LOGIN` | do not set | |

   The older `AZURE_AD_TENANT_ID` / `AZURE_AD_CLIENT_ID` / `AZURE_AD_CLIENT_SECRET` /
   `AZURE_AD_REDIRECT_URI` names are still read as fallbacks.

   If any Entra setting is present but the set is incomplete or unsafe (for example tenant
   `common`, an `http://` redirect on a non-localhost host, no client credential, or no
   `SESSION_SECRET` in production), the server logs
   `[auth] Entra ID sign-in is NOT active, configuration is incomplete:` with the reasons and
   **no sign-in is available** (it does not fall back to demo login).
4. **GitHub `production` environment variables** used by `.github/workflows/deploy.yml` (only
   with OIDC deploy login; with a publish profile, set the app settings by hand):
   `AZURE_RESOURCE_GROUP`, `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `APP_URL`,
   `SESSION_SECRET_KV_URI` (the `https://<vault>.vault.azure.net/secrets/<name>/` URI) and one of
   `ENTRA_FIC_MANAGED_IDENTITY_CLIENT_ID` or `ENTRA_CLIENT_SECRET_KV_URI`; optional
   `ENTRA_ROLE_MAP`. These are identifiers and URIs, not secrets. The workflow then checks
   `/api/v1/auth/config` reports `authMode: "entra"` after the deploy and fails otherwise.
5. **Scale-out**: sign-in state travels in an encrypted cookie keyed from `SESSION_SECRET`, so any
   instance can finish a sign-in. Logout revocation is still in memory per instance (existing
   limitation); keep ARR affinity on or one instance until sessions move to a shared store.

## 4. Role mapping options

Default: the four app role values in section 2.4. To use other values, or Entra **group object
IDs**, set `ENTRA_ROLE_MAP`, which then replaces the defaults entirely:

```json
{"CICompass.Admin":"admin","8f1c...-group-object-id":"project_manager","CICompass.Viewer":"viewer"}
```

Group IDs only work if the app registration emits a `groups` claim (Token configuration -> Add
groups claim). Users in more than 200 groups get an overage marker instead of the list; CI Compass
refuses them with a clear message rather than calling Graph. App roles avoid both problems, which is
why they are the default.

## 5. Live end-to-end test (needs you; the repo cannot reach your tenant)

Prerequisites from you: the tenant ID, client ID, the App Service URL and two test users, one
assigned `CICompass.Admin`, one assigned **no** role (plus, ideally, one `CICompass.Viewer`).

| # | Step | Expected |
|---|---|---|
| 1 | Deploy, open `https://<app>/api/v1/auth/config` | `"authMode":"entra"` |
| 2 | Open the app, click **Sign in with Microsoft** as the admin user | Microsoft page, MFA prompt per your CA policy, back in the app as admin |
| 3 | Admin console -> audit log | `ENTRA_SIGN_IN_SUCCESS` with your tenant ID and object ID |
| 4 | Sign out | Redirected through Microsoft sign-out, back to the login page |
| 5 | Sign in as the user with no role | With "Assignment required = Yes": Microsoft shows `AADSTS50105`. With No: app shows "no CI Compass role" |
| 6 | Sign in as the viewer | Read-only: write actions return 403 |
| 7 | Change the viewer's assignment to Admin in Entra, sign out and in | Now admin (audit shows `roleChanged`) |
| 8 | Admin console: suspend the viewer, viewer signs in again | "account is suspended or pending" |
| 9 | `POST https://<app>/api/v1/auth/microsoft/initiate` with any email | 404 `DEMO_LOGIN_DISABLED` |
| 10 | Start a sign-in in one browser, paste the Microsoft redirect into another | "sign-in attempt expired or did not start in this browser" |

Troubleshooting: App Service -> Log stream shows `[auth] Entra sign-in refused: <code>: <detail>`
including any `AADSTS` code from Microsoft. Common ones: `AADSTS50011` redirect URI mismatch
(`APP_URL` vs the registered URI), `AADSTS7000215` wrong client secret, `AADSTS700016` wrong
client ID or tenant, `AADSTS50105` user not assigned.

## 6. Go-live checklist (demo off)

Do these in order when Entra testing (section 5) has passed:

1. Remove `DEMO_LOGIN` from the GitHub `production` environment variables (the deploy fails while it is set).
2. Confirm the production App Service has `APP_ENV=production` (the deploy sets it) and no `DEMO_LOGIN`.
   `APP_ENV=production` alone is what switches demo login off: demo is on by default in every
   other tier, so never leave a go-live App Service on `staging`, `test` or `development`.
3. Deploy with tier `production`. The workflow refuses to run without Entra settings and fails if
   `/api/v1/auth/config` reports `demoLoginActive: true` or `authMode` other than `entra`.
4. Open the app: no red demo banner; the login page shows only "Sign in with Microsoft".
5. Audit log: no `DEMO_LOGIN_ENABLED_AT_STARTUP` entry after the go-live deploy time.
6. Suspend or delete the seeded `*@ci-compass.local` demo accounts in the admin console.
7. When staging no longer needs the demo roles, set the GitHub `staging` environment variable
   `DEMO_LOGIN=false` and redeploy staging (unset means on in staging).

## 7. Local development

- Demo login (no Microsoft): on by default for a local run (`APP_ENV` defaults to `development` off App Service; `make dev` and `make offline` also set `DEMO_LOGIN=true`). `DEMO_LOGIN=false` hides it.
- Real Entra locally: register the localhost redirect (2.2), use option B with the secret in your
  untracked `.env` and set `APP_URL=http://localhost:3000`. Demo login switches itself off.

## 8. Known gaps

- Sessions are the app's own HMAC tokens held in browser memory, renewed while the user is active;
  a page reload means signing in again (Microsoft usually completes it silently).
- Without the absolute cap (`SESSION_ABSOLUTE_MAX_HOURS=0`) an active session never ends and a role
  removed in Entra is never re-checked for that user. Keep a cap.
- Logout revocation is per-instance memory (see 3.5).
- App Service Easy Auth was the alternative in the security assessment. This in-app flow was chosen
  so role mapping, tests and local runs live in the repo; do not turn on Easy Auth as well.
