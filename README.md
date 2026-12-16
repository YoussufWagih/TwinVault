# TwinVault

TwinVault is being developed as two related products:

- **Internal Vault** — a private workspace for a company's invoices, uploaded source documents, and supplier/manufacturing records. Access is scoped to active organization members.
- **Public Index** — a separate public supplier directory. It must receive only explicitly approved, allowlisted information; private invoice records are not queried directly by the Public Index.

The current branch contains a working development foundation, not a production-ready SaaS.

## Local development

Run these commands from the project root.

### 1. Install dependencies

```powershell
npm install
npm run api:install
```

### 2. Configure environment files

Copy the example files:

```powershell
Copy-Item .env.example .env.local
Copy-Item server/.env.example server/.env
```

Fill in the required development Supabase and OCR-provider settings in the appropriate local environment files. Do not commit these files. Never put a Supabase service-role/secret key in frontend variables or expose it to the browser.

### 3. Start the frontend and API

Open two terminals in the project root.

Terminal 1:

```powershell
npm run dev
```

Terminal 2:

```powershell
npm run api:dev
```

The Vite frontend normally runs at `http://localhost:5173`; the API listens at `http://localhost:4000`. `GET /health` is a public health check. Business API routes require a valid Supabase access token in `Authorization: Bearer <token>`.

## Host the frontend and API on Vercel

Deploy the repository root with the Vite preset. The included Vercel configuration
installs both packages and routes `/api/v1/*` to Express on the same domain.
The browser defaults to same-origin in a production build; remove any stale
`VITE_API_BASE_URL` override from the relevant Vercel environment before redeploying.

- Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the development
  project's URL and publishable/anon key. The Vercel API can reuse this public
  pair without exposing any additional credential. If you explicitly set the
  backend equivalents `SUPABASE_URL` and `SUPABASE_ANON_KEY`, set both to
  the same project's public configuration.
- Invoice OCR is off by default. For an isolated OCR test, opt in with
  `VITE_ENABLE_INVOICE_OCR=true` in the frontend and API environments. Set
  `AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT` and
  `AZURE_DOCUMENT_INTELLIGENCE_KEY` as server environment variables. Do not
  add a `VITE_` prefix. Original files still upload directly to private Supabase
  Storage, not through a Vercel Function. Private originals can be up to 25 MB.
  Automatic extraction defaults to 4 MB for the Azure Free tier. Azure Free
  also processes only the first two pages, so review every result against the
  original. On a verified higher-capacity tier, you can set the server-only
  `AZURE_DOCUMENT_INTELLIGENCE_MAX_FILE_MIB` to an integer from 1 to 25.
  See [Azure service limits](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/service-limits?view=doc-intel-4.0.0).
- TwinVault currently archives PDF, JPG and PNG, not HEIC originals. For new
  iPhone photos, [Most Compatible camera mode](https://support.apple.com/en-eg/116944)
  saves JPEG, or upload a PDF scan. Check the real iPhone picker separately.
- Verify that `GET /health` returns JSON with `configured: true`, an
  unauthenticated `GET /api/v1/organizations` returns JSON with HTTP 401,
  and a signed-in test user can open its intended workspace. Complete these
  checks on a preview with synthetic data before promoting it.

## Sample stock demo

Open `/demo/index.html` on the frontend, or choose **Try with sample stock**
from the Internal Vault sign-in screen. Record a delivery or shipment to see
stock and transaction history update. This demo needs no credentials and does
not connect to Supabase or use company data. Sample transactions persist only
in the current browser and can be reset from the demo.

## Supabase development database

Use a dedicated development Supabase project.

1. Install the Supabase CLI and authenticate:

   ```powershell
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   ```

2. Review migrations before applying them. Apply only to the intended development project:

   ```powershell
   npx supabase db push
   ```

3. Run database tests where configured:

   ```powershell
   npx supabase test db
   ```

Do not use production credentials for local development or tests. Backups and restore procedures must be established and tested before production use.

## Architecture and security model

- The browser uses Supabase Auth for authentication.
- The API verifies bearer tokens with Supabase Auth before handling protected requests.
- The API uses the authenticated user's JWT for database access so PostgreSQL row-level security (RLS) remains in force.
- Private records are associated with an `organization_id`; RLS policies enforce organization membership and role restrictions.
- Initial organization roles are `owner`, `admin`, `manager`, and `employee`.
- Private uploaded files use the `private-invoices` storage bucket. The API checks document metadata and issues short-lived signed download URLs.
- The Supabase service-role/secret key must never be placed in frontend environment variables.
- The Public Index is not yet a separately deployed, persistent public database. Publication must remain an explicit approval-and-allowlist process.

## Implemented development functionality

The current branch includes:

- Supabase sign-up/sign-in UI and authenticated session handling.
- Organization creation and organization-scoped membership listing.
- API health, identity, organization, invoice, and document endpoints.
- RLS-backed organization isolation for private records.
- Private invoice/document upload with file-type and size checks, metadata registration, and signed downloads.
- Invoice records with multiple line items.
- Invoice OCR integration and editable extracted fields.
- English/Arabic interface content and Arabic search normalization.
- A prototype Public Index with clearly identified sample data.

These features have not all been independently verified in a production deployment. A successful local build or CI run does not replace live security, usability, and recovery testing.

## Private pilot

Apply the three December 10 migrations in order to a dedicated development
database before testing this build. The API and browser now expect the new invoice fields
and team functions. See [the pilot checklist](PILOT.md) for release checks.

- Owners and admins invite employees and managers using a verified email address.
  Invitations appear in TwinVault for seven days. No invitation email is sent.
  The recipient must sign up or sign in with the same confirmed address.
- Use **Manage team** to revoke invitations, change employee/manager roles,
  suspend access or restore it. Members can switch between their workspaces.
- **Forgot password?** uses Supabase recovery email. Allow the exact app origin
  with a trailing slash in Supabase Auth redirect URLs and configure email delivery.
- Invoice entry accepts a three-letter currency code. Totals use two decimal places
  and are grouped by code. Unknown historical currencies remain unspecified.
  Search and totals cover loaded pages. Use **Load more invoices** for older records.
- Upload an invoice to enter it manually, or choose **Enter manually** on an
  existing unlinked original. Leave the date blank if it is missing. The file
  is linked atomically on save. **Extract data** is only shown when scanning
  is enabled. Review any suggestions against the original before saving.
- Inventory covers receipts, sales, transfers, bills of materials, production
  orders and location balances. A manager, admin or owner posts stock changes.

## Known gaps before production

- The Public Index is a sample directory with local previews. There is no live publication,
  quote submission or internship application service.
- Live Supabase, recovery email, Azure OCR, real-device checks, monitoring and
  backup restoration still need verification in the target environment.
- Transaction and stock movement histories load in pages. Production order and catalog
  views still have display limits. There is no accounting integration,
  currency conversion or support for three-decimal invoice totals.

**Do not use TwinVault to store real confidential company information until production hosting, access controls, file handling, backup/restore, and security testing have been reviewed and approved.**

## Useful commands

```powershell
npm run lint       # frontend lint
npm run build      # production frontend build
npm run api:check  # API syntax check
npm test --prefix server  # includes disposable PostgreSQL business workflow tests
npm run dev        # frontend development server
npm run api:dev    # API development server
```
