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

## Verified deployment baseline

- **Production, Dec 11:** the public app and health check returned HTTP 200; an unsigned workspace request returned HTTP 401 with `no-store`. The public JavaScript bundle points to TwinVault-Development, not the staging project. A read-only schema check there found no invoice-currency column, invoice-workflow RPC, workspace team RPC, or stock-reversal RPC. Do not promote the feature preview against that schema without reviewing the five pending migrations and the release plan.
- **Protected preview, code candidate `81290cd`:** the separate staging database has 12 migrations and all four schema features checked above. The preview passed signed-out routing and sample contact-draft checks. Signed-in manual invoice and stock-reversal tests passed on Dec 11 (details below). Private original upload, linking, and retrieval passed on the protected preview; live OCR is not configured there. Forty local tests passed as well as lint and build.
- **Test in this order:** manual invoice edits/deletion and stock receipts/reversals first, then private synthetic upload/retrieval, then live OCR. Azure is not configured for the protected preview. Do not block the manual workflow on Azure or test uploads with customer records.

## Before inviting a pilot client

| Check | Expected result | Status |
| --- | --- | --- |
| Preview | Vercel serves the app and same-origin API; the sample contact flow sends nothing | Passed on protected preview |
| Development database | Review the pending migrations, take a backup and apply through `202612160001_opening_stock.sql` in a dedicated staging project | All 14 applied in isolated staging; production rollout pending |
| Access | Run the existing Supabase database tests. Confirm the owner and employee see the intended workspace with synthetic records | Owner sign-in and workspace creation passed in staging; extra hosted role checks pending |
| Team | Invite a verified test account, join, switch organizations, change role, suspend and restore | Local SQL covered, hosted check pending |
| Recovery | Open a Supabase recovery email in a fresh browser, set a new password, then sign in with it | Requires redirect allowlist and email delivery |
| Invoice | Upload a sample, review the suggested fields, save once, reopen and download the correct original. Confirm EGP and USD remain separate | Manual create/edit/delete plus original upload/link/download passed in staging; Azure pending |
| Stock | Receive 10 units, transfer 8, consume 6 to produce 3, sell 1. Confirm 2 raw units remain at each location and 2 finished units remain | Receipt/reversal and the full two-location cycle passed in staging |
| Devices | Review Arabic and English sign-in, entry, downloads and stock on iPhone and desktop. Test how the iPhone picker handles a High Efficiency photo | Browser viewport tested; real device pending |
| Operations | Confirm monitoring, data retention, backup restoration and a rollback owner. Complete access and privacy review | Before any confidential data |
| Paid pilot | Verify that the hosting plan allows commercial use and that an outside tester can confirm signup and recover a password | Check actual plan and mail settings before inviting a client |

## Release order

1. Use the integrated changes from PR #7 and confirm the current candidate SHA in Vercel. Keep the original main prototype separate.
2. Configure preview-only environment values following the README. Release manual-first: leave `VITE_ENABLE_INVOICE_OCR` unset or false in both the frontend build and API. Keep Azure credentials server-side. Enable scanning only after an isolated hosted extraction, review, save and original-download check passes.
3. Identify the Supabase project referenced by the currently deployed live app before any migrations. The project labeled Development is not isolated if the production frontend points to it. Use the separate staging project with settings scoped to the preview. Its existing migration ledger uses application-time IDs; original repo version IDs are in the migration names. Compare ledger entries and actual schema before attempting a CLI push or repairing metadata. Do not replay migrations based on a numeric mismatch alone. Never copy customer data to staging. Record the deployed commit and test outcomes in the pull request.
4. Keep real supplier publication off. Only promote a reviewed build after
   the checks above have passed and production approval has been given.


## Production upgrade rehearsal

`node --test server/test/production-upgrade.test.js` runs the nine existing
migrations in a disposable database, creates a synthetic invoice with a linked
original and posted stock, then applies only the five pending migrations. It
checks that the prior data, permissions, ledger and old API write shapes remain
compatible. It also reverses a receipt posted before the upgrade. The local
rehearsal then restores a synthetic database snapshot into a fresh PGlite
instance, verifies a separately restored originals directory against checksums,
checks original record links and stock, and exercises tenant filtering using
synthetic PostgreSQL auth subjects. This is not a production backup or proof
of Supabase sign-in, private signed URLs, or hosted object recovery.

Before an approved production rollout:

1. Verify the live deployment, database target, and exact five pending
   migrations. Record the live deployment and its commit. The Dec. 18 Vercel dashboard showed production serving `092522b` from `dot/twinvault-hosted-workspace`; the configured automatic production branch displayed as `main`, which still contains the old prototype. Merging the stacked PR #7 into its review base is not a production deployment.
2. Confirm there is a restorable database backup and a separate backup for
   private original files. [Supabase database backups](https://supabase.com/docs/guides/platform/backups)
   exclude actual Storage files. Keep backups private and never copy live records
   into staging. Reconcile the database's `documents.storage_path` references
   against exported `private-invoices` object keys. Check counts and checksums,
   then rehearse with a synthetic restore: a signed-in owner should download an
   identical original, while another workspace must not be able to download it.
3. Apply only the reviewed schema changes. Smoke-test the old app against the
   upgraded schema first. Then build the approved commit for **Production** with
   production-scoped settings. Do not repoint the live domain at the shared
   staging preview or push the old prototype branch.
4. Verify the live build uses the intended production Supabase project and
   preserves private API auth. Define the fallback before enabling writes:
   - **Before new-format writes:** use the previous deploy only if it passed an
     upgraded-schema smoke test and no new-format writes occurred. If that is
     uncertain, treat it as after-write recovery.
   - **After new-format writes:** `092522b` is not an approved fallback. It
     omits currency from the invoice response, formats all totals with `$`,
     and uses the printed number as a row key. First verify a compatible
     repair or fallback in isolation; pause writes through an approved
     maintenance procedure if needed. Do not restore the old uniqueness
     constraint, delete valid invoices, or change the currency to force a rollback.
   - Rehearse the exact fallback with two suppliers' `000001` records in EGP
     and USD and distinct uploaded originals. After reload, check the correct
     record, currency and matching bytes for each; check stock balances and
     reversal history. Leave additive schema in place unless a separate
     database recovery plan is approved. The local upgrade test proves
     database links and data isolation, not a compatible old UI or recovered
     Storage bytes.

## Read-only recovery for upgraded data

Keep a tested revision of the upgraded app available before accepting new writes.
Build that revision against the intended environment with the server setting
`TWINVAULT_READ_ONLY=true`. Keep OCR off. Leave the five additive migrations in
place. Never promote a preview that contains staging credentials.

1. Run `scripts/rehearse-local-supabase-restore.sh` on a disposable Docker runner.
   It writes synthetic data in normal mode, restores into a second local stack
   and starts the API in read-only mode. It checks team access, two suppliers
   sharing invoice number 000001, distinct files, EGP and USD, stock correction
   and the reversal ledger. It also checks a different company's access is denied.
2. Verify the candidate with `TWINVAULT_SMOKE_MODE=read-only` and the exact
   `TWINVAULT_SMOKE_ORIGIN` using `node scripts/smoke-hosted.mjs`. Without a
   test session this checks only the shell, health, mode and signed-out privacy.
   Sign in on an isolated preview and compare both invoice originals and stock
   history after refresh. Switch companies and sign out to check data separation.
3. The read-only screen removes upload, team and editing controls. This API
   rejects authenticated changes with HTTP 503 and `WORKSPACE_READ_ONLY`.
   Auth and existing signed downloads still work. This is an application
   fallback only. Old tabs, other deployments and direct Storage or database
   clients can still have independent access. For a consistent backup or a
   database-wide write freeze, stop all writers separately and reconcile files.
4. To resume, release the reviewed compatible revision with the flag unset or
   false and repeat smoke checks in normal mode. Keep a separate, tested copy
   of the actual production database and original files before any upgrade.

For sign-up and password recovery, allow the exact app origin plus a trailing
slash in Auth redirects. Both flows request that root without any preview query.
Confirm hosted email delivery and callback access from a fresh session.

## Verify a private-original export offline

The database backup and a separate Storage export are both required. Retain
original object keys under a dedicated export directory, and place the
`documents` JSON and digest manifest **outside** that directory, in the same
restricted, encrypted backup location. Never commit any of these files.
Export only the `storage_path` and `size_bytes` fields for this check. Keep
the Storage export and database snapshot in sync by coordinating the backup
window. Do not discard untracked files or rewrite paths to make the check pass.

```sh
node scripts/check-private-originals.mjs seal exported-objects documents.json sha256.json
node scripts/check-private-originals.mjs verify restored-objects documents.json sha256.json
```

Sealing checks that each documented key has exactly one file of the recorded
size, that no untracked files are present, and that the export has no symlinks.
Verification also detects changed file contents, even at the same size.
Keep the digest manifest unmodified; these checks compare restored bytes to
the export and do not by themselves prove the database restore or authorization.
Confirm those with a signed-in synthetic restore drill before rollout.

### Restore acceptance: original accounts and tenant isolation

1. In a disposable source, create two unrelated synthetic accounts and their
   separate workspaces. Upload and link a synthetic invoice original as the
   first account. Record the original Auth IDs, workspace memberships, and
   fixture digest in the private drill notes.
2. Following the [Supabase restore procedure](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore),
   restore synthetic Auth accounts and application data into a clean isolated
   target, preserving the user IDs referenced by memberships, invoices, and
   uploads. Restore Storage bytes to the original object keys separately.
   Never copy production accounts, signing secrets, or files into this drill.
3. Point only a test deployment at the restored project. Use two new browser
   sessions and sign in as the original synthetic accounts. Old sessions are
   not evidence of recovery; [Supabase documents](https://supabase.com/kb/troubleshooting/migrating-auth-users-between-projects)
   that a new signing key requires a fresh login.
4. Verify each account sees its original workspace. The original invoice owner
   must download matching bytes through TwinVault. The unrelated account must
   not see the first workspace or get a signed download URL for the first
   invoice's document. Do not use an admin or service role to pass this gate.
5. Log only the tested build, source and target environment, pass/fail results,
   and fixture checksum. Mark this a synthetic drill, not evidence that the
   actual production backup has been restored.

### Disposable-stack result: Dec 20

[GitHub Actions rehearsal](https://github.com/YoussufWagih/TwinVault/actions/runs/50599682557/job/156131535402)
passed on `2f7d5ba` using two fresh local Supabase stacks and ordinary signed-in
API clients, not browser sessions. The second stack restored both Auth IDs and
workspace memberships, reopened the EGP invoice, and returned a byte-identical
private original to its owner. The unrelated company could neither open that
invoice nor obtain a signed link through TwinVault or Storage. Results apply
only to synthetic data: the actual production database and separate Storage
backup, and signed-in hosted release verification, are still release gates.

### Production backup and restore scope

Production uses the nine-migration baseline through `202612080008`. Its
Supabase Free dashboard did not offer scheduled backups when checked on Dec 20.
Before rollout, create a logical backup on a trusted runner using the
[documented roles, schema and data procedure](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).
Retain the baseline migration ledger separately and capture or verify the
managed-schema customizations, including the private bucket configuration and
the four TwinVault `storage.objects` policies. Replay or restore those policies
on a clean target before testing a normal signed-in download; do not overwrite
Supabase-managed schemas wholesale.

Export private invoice originals separately. A read-only Dec 20 reconciliation
counted one listed original and one object, with no missing or untracked keys.
Recheck the count during the backup window. If unchanged, a trusted operator
can download the single object without setting up a new S3 integration.
Record its exact key, content type, size and digest in a private manifest;
restore through Storage, not by inserting rows into `storage.objects`.
Keep the database dump and object bytes at an owner-approved encrypted
destination. Do not place them in GitHub, staging, or chat. Counts and the
disposable rehearsal do not substitute for a recoverable production copy.

## Signed-in staging checks on Dec 11

- Created a synthetic workspace through the protected preview with a disposable staging owner. Saved invoice TV-QA-1211 at EGP 450, corrected it to EGP 475, and verified the corrected buyer and total after a reload. Confirmed deletion, then verified it was still absent after another reload.
- Recorded and posted a 10-unit purchase in the synthetic receiving location. Stock showed 10 units. Reversal restored zero stock, retained the original transaction as Reversed, and showed both +10 and −10 movements in Stock history.
- The visible native file picker successfully uploaded a synthetic PNG to the private bucket. Used Enter manually to preselect and link it to invoice TV-QA-FILE-1211; the link persisted across reload and the UI did not allow deletion of the linked invoice. Downloaded the original from the invoice on code candidate `9cfa261` and verified its SHA-256 matched the uploaded bytes. The browser showed the expected missing OCR configuration message; then manual entry worked. Real iPhone picker/camera capture and live Azure extraction remain separate checks.
- No production records, deployment, or database schema were changed.

## Signed-in staging checks on Dec 14

- On candidate `e60a4ab`, posted a synthetic ten-plate receipt at Receiving,
  transferred eight plates to Production, consumed six there to make three
  finished sets, and dispatched one set. After reload, there were two plates
  at each location and two sets at Production. The sale and all six stock
  movements remained visible. Recording a separate invoice did not change stock.
- Saved a synthetic invoice with a unique Arabic/English term only in a line
  description. Searching the Arabic-Indic invoice ID and the mixed-language
  line term each returned only that invoice. This verifies loaded invoices,
  not whole-archive search. The signed-out public search is a separate check.
- No production data, configuration, or deployment was changed.

## Invoice numbers from multiple suppliers

The staged workspace reproduced a conflict when QA Backing Plates and QA
Packaging both used printed number 000001. The candidate migration permits
that number for different suppliers and keeps it unchanged on screen. Same
number and normalized supplier name still conflicts. Unknown issuers retain a
separate one-per-number rule; this is name-based duplicate detection, not
verified issuer identity. An already-linked original still cannot be linked
again. After applying the migration to isolated staging, both invoices retained
000001 and opened the correct supplier details. A third entry with the same
supplier and different capitalization/spacing was rejected. Local tests
also verify that editing one invoice leaves the other unchanged. Do not deploy
the migration to production before recovery checks and release approval.

## Candidate checks for invoice corrections and contact

Use two test accounts in separate workspaces. Verify that an owner or admin can
edit and delete a synthetic manual invoice, a manager can only edit, and an
employee cannot change either. Check that an attached source file prevents
deletion and that stale edits do not overwrite newer changes. For stock, compare
balances before the transaction and after its reversal, confirm the original and
offsetting movements remain visible, and retry the reversal once. Keep the
Public Index in sample mode: preview and copy all three contact drafts in English
and Arabic, with no recipient and no actual emails sent.

For live OCR, the [synthetic invoice fixture](docs/fixtures/synthetic-invoice.png)
contains no real records. Expected: invoice TV-SAMPLE-1042, March 12, 2025,
three line items (EGP 210.00, EGP 142.00, EGP 48.00), total EGP 400.00.
Run extraction, review or correct the form, save once, reload and download the
original. Compare the date and every row against the image. Confirm the header
unit cost stays blank for multiple lines, and that correcting a line description
updates the materials summary and persists. Compare the downloaded original
against the fixture checksum; keep all test records in staging.

Then check the [synthetic Arabic/EGP invoice](docs/fixtures/synthetic-ar-egp-invoice.png):
TV-AR-1043, ١٣ مارس ٢٠٢٥ (2025-03-13), two lines (EGP 300.00 and 150.00),
total EGP 450.00. Record whether the model or reviewer supplied the date,
currency and totals. An absent or conflicting currency must remain blank
until reviewed. Confirm the saved record and original retrieval separately.

For the historical USD regression, use the fictional
[dated USD scan](docs/fixtures/synthetic-usd-invoice.png) and the distinct
[undated USD scan](docs/fixtures/synthetic-usd-no-date.png). Both total USD 755
across Logo (1 × 500), Banner (2x6m, 2 × 45), and Poster (1x2m, 3 × 55).
Record the extraction before editing: the dated scan should show 2030-06-02;
the undated scan should not invent a date. Review the line descriptions and
leave the invoice-level unit cost blank. Save both once, reload to confirm
the date or its absence persists, verify USD and EGP are shown separately,
and verify both originals. This separates extraction quality from form save
behavior. Local mocked extraction is not an Azure service check.

### PDF coverage and manual fallback

[Azure Document Intelligence Free](https://learn.microsoft.com/azure/ai-services/document-intelligence/service-limits?view=doc-intel-4.0.0)
processes only the first two pages. The app keeps the full PDF privately,
but offers automatic extraction only for PDFs with up to two verifiable
pages. If the provider does not confirm every page, the app does not show
any suggested fields or totals. Use **Enter manually** to link the intact
original. In staging, check a fictional three-page PDF with an extra line
on page three: upload and download should preserve all pages, and **Extract
data** should explain the limit without prefilling the invoice. Verify a
two-page fixture with the configured Azure resource separately.

### Manual capture when scanning is off

Automatic scanning is opt-in. Leave `VITE_ENABLE_INVOICE_OCR` unset or
`false` in the app and API environments until hosted extraction is verified.
With scanning off, a successful upload opens the linked manual invoice
form directly; or choose **Enter manually** from an unlinked file later.
The date starts blank. On the USD fixtures save TV-USD-755 with the printed
date 2030-06-02 and TV-USD-756 without a date, both USD 755. Reopen them
after reload and check each original download.

### Run the live scanner and phone checks separately

- For Azure, first verify the existing resource's current tier and the two
  server-only variable names in the feature branch's Preview configuration.
  Use only approved preview credentials and set `VITE_ENABLE_INVOICE_OCR=true` for the isolated test environment only. A new deployment is required after
  changing variables; the app health route is not proof of live extraction.
  Run the four synthetic fixtures one at a time to avoid Azure Free-tier
  throttling. Record recognition errors separately from a rate limit or an
  absent configuration. If using Azure's Studio, label its result as a model
  check, not a TwinVault integration pass.
- In Safari on a real iPhone, use a non-sensitive Photo Library test image with
  the current camera settings. After selecting it, press **Upload file** and
  check the stored type, size, and original download. A successful selection is
  not a successful upload. A successful JPEG upload is not native HEIC support.
  If native HEIF is rejected, test an isolated prototype of the exact native
  format across picker, API, private storage, download, and Azure before
  choosing whether conversion is needed. The Files document scanner is a PDF
  fallback for paper, not a substitute for the Photo Library check.

Read-only check of the full hosted routing surface:

```sh
TWINVAULT_SMOKE_ORIGIN=https://your-approved-preview.example node scripts/smoke-hosted.mjs
```

Optionally provide `TWINVAULT_SMOKE_TOKEN` as a short-lived synthetic test
user session via environment variables, and `TWINVAULT_SMOKE_ORG` as that
user's staging workspace UUID. The command makes GET requests only, rejects
redirects, and logs check names only. Never paste a token into chat or a plain
shell command that would save it in history. For a protected Vercel preview,
use the signed-in browser rather than removing protection.


### Start with stock the factory already owns

Use an isolated test workspace and an owner or manager. Create a fictional
item and two locations. Record 24 units at Main and 8 at Overflow with
**Opening stock**. No supplier, price, or purchase should appear. Check
that the signed-in balances and ledger survive reload, an employee cannot
post the count, and duplicate counts or a warehouse from another company
are rejected. Then receive 6 at Main, transfer 5 to Overflow and sell 4
from Overflow: both balances should end at 25 and 9 respectively.
A mistaken count can be reversed and replaced only if no other
movement has happened for that item at that location. This is not a
general cycle-count or inventory-valuation feature.


### Verify first-time email access separately

A preconfirmed test account verifies the signed-in workflows, not customer
registration. [Supabase Auth’s built-in mail service](https://supabase.com/docs/guides/auth/auth-smtp)
is restricted to team addresses. Observe the deployed mail and redirect
settings before testing an approved outside address. In a clean Safari
session, verify receipt, confirmation, return to the correct TwinVault
environment, and a subsequent sign-in. Verify account recovery separately.
Do not substitute the Vercel share token for a TwinVault sign-in or add it
to email redirect URLs.

The [Dec 21 disposable-stack email check](https://github.com/YoussufWagih/TwinVault/actions/runs/50762293203/job/156644406496)
verified a real signup confirmation and recovery email using local Supabase
and Mailpit. It redeemed the links with the Auth SDK: confirmation enabled
fresh sign-in, and reset rejected the old password and kept the original
account ID. The hosted mail provider, browser callback, and iPhone Safari
are separate checks. The staging share URL reaching sign-in does not imply a
bare callback opened from Mail will pass Vercel deployment protection.
