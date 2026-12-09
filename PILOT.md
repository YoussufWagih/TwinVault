# TwinVault private pilot

The pilot covers invoices and stock operations. Use synthetic documents until
the hosted checks below pass and the owner approves client access. The supplier
directory is a local preview. Nothing is published to a live index.

## What the build checks

Run from the repository root with Node 22 or 24.

```sh
npm ci
npm ci --prefix server
npm run lint
npm run api:check
npm test --prefix server
npm run build
```

The suite uses a disposable PostgreSQL database with fixture Auth and Storage
schemas. It applies every migration in filename order. It also exercises the
hosted Express handler with a simulated Supabase service. No live credentials
are needed for these tests.

## Before inviting a pilot client

| Check | Expected result | Status |
| --- | --- | --- |
| Preview | Vercel serves the app, the health check returns JSON with configured true, and the sample stock demo loads | Verify on the preview |
| Development database | Review the pending migrations, take a backup and apply through `202612100002_workspace_team.sql` in the dedicated development project | Pending authorized database rollout |
| Access | Run the existing Supabase database tests. Confirm the owner and employee see the intended workspace with synthetic records | Awaiting development setup |
| Team | Invite a verified test account, join, switch organizations, change role, suspend and restore | Local SQL covered, hosted check pending |
| Recovery | Open a Supabase recovery email in a fresh browser, set a new password, then sign in with it | Requires redirect allowlist and email delivery |
| Invoice | Upload a sample, review the suggested fields, save once, reopen and download the correct original. Confirm EGP and USD remain separate | Manual entry and SQL covered locally, hosted storage and Azure pending |
| Stock | Receive 10 units, transfer 8, consume 6 to produce 3, sell 1. Confirm 2 raw units remain at each location and 2 finished units remain | Local SQL passed, hosted check pending |
| Devices | Review Arabic and English sign-in, entry, downloads and stock on iPhone and desktop | Browser viewport tested, real device pending |
| Operations | Confirm monitoring, data retention, backup restoration and a rollback owner. Complete access and privacy review | Before any confidential data |

## Release order

1. Use the development branch and Dot's hosted API changes from PR #1.
   Keep the original main prototype separate.
2. Configure preview-only environment values following the README. Keep Azure
   credentials on the server. Use manual entry if the pilot excludes OCR.
3. Review and apply the development database changes before testing the preview.
   Record the deployed commit and test outcomes here or in the pull request.
4. Keep real supplier publication off. Only promote a reviewed build after
   the checks above have passed and production approval has been given.
