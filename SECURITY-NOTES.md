# TwinVault — security milestone 1

## What changed in this update

- Publishing from Internal Vault now opens a review screen first.
- The user must explicitly choose **Approve and publish** before a profile is added or updated in Public Index.
- The public profile is rebuilt from an allowlist: company name, location, industry, material, capacity, certifications, and internship roles.
- Private tags and OCR/source-document metadata are no longer copied into public search keywords.
- Legacy hidden `arabicKeywords` metadata is cleared when an existing profile is updated through this flow.
- The review screen lists what will be public and what remains private.
- CSV export now escapes embedded quotes and prefixes spreadsheet formula-like values to reduce CSV formula injection risk.
- The public dossier wording no longer implies that a company has been independently verified merely because a profile exists.

## Important limitations — this is still a prototype

This update does **not** make the application safe for real confidential records. The app still has:
- no authentication or server-side authorization;
- no backend or persistent database;
- no tenant isolation;
- no encrypted document storage;
- no audit log or server-side publication approval record.

The review modal is a user-facing safeguard only. A user can still inspect or alter browser-side data, and the data is still bundled/client-side. Do not enter real customer invoices, supplier identities, prices, contracts, or other confidential information.

## Next engineering milestones

1. Decide deployment model: dedicated private instance/database per client versus an on-premises deployment.
2. Implement server-side identity, authorization, and tenant isolation for Internal Vault.
3. Create a physically separate Public Index data store and a controlled publication API.
4. Persist approvals and publication history server-side, with a withdrawal workflow.
5. Add document storage, backups, encryption, and audit logging.
6. Add automated tests proving that private fields and metadata never enter public responses or exports.

## Local setup

```bash
npm install
npm run dev
```

For a production build:

```bash
npm run build
```

## Milestone 2 cloud foundation (December 2026)

Added a Supabase/PostgreSQL tenant foundation with RLS, an authenticated custom API, organization onboarding RPC, invoice endpoints, and metadata-only audit triggers. The API verifies Supabase access tokens and uses the caller's JWT for database access; it does not use a service-role key.

The SQL migration and pgTAP test are authored but have not yet been applied or executed against a Supabase project. The frontend still contains mock records and has not been connected to these endpoints. No real data should be entered until the remaining authentication UI, storage policies, API integration, deployment configuration, and security tests are completed.
