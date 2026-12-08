# TwinVault

TwinVault is being developed as two separate products:

- **Internal Vault** — confidential company records, available only to authorized company members.
- **Public Index** — a separate public supplier directory. Private Internal Vault data is never queried directly by the Public Index.

The current repository contains the React/Vite prototype and the first Cloud Backend foundation.

## Local development

### 1. Frontend

```bash
npm install
cp .env.example .env.local
npm run dev
```

### 2. API

In a second terminal:

```bash
npm run api:install
cp server/.env.example server/.env
npm run api:dev
```

The API listens on `http://localhost:4000`. `GET /health` is a public health check. Business routes require a valid Supabase access token in `Authorization: Bearer <token>`.

### 3. Supabase project

1. Create a Supabase project for the TwinVault development environment.
2. This development package is preconfigured with the Project URL and publishable key you supplied. The values are in `.env.local` and `server/.env`; both files are ignored by Git. If you rotate the publishable key, update both files. Never put a service-role/secret key in either file.
3. Install the Supabase CLI and authenticate:

   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push
   ```

4. Run the database isolation tests:

   ```bash
   npx supabase test db
   ```

Use a separate Supabase project for production. Do not use production credentials for local development or tests.

## Architecture and security model

- The browser uses Supabase Auth only. Business records must be accessed through the TwinVault API.
- The API verifies each bearer token with Supabase Auth, then makes database requests using that user's JWT and the publishable/anon key. This preserves PostgreSQL RLS enforcement.
- The Supabase service-role/secret key is not used by this API and must never be placed in frontend environment variables.
- Each private row is associated with an `organization_id`. PostgreSQL RLS checks active organization membership and role on every request.
- Initial roles are `owner`, `admin`, `manager`, and `employee`.
- The Public Index is not stored in this database. This database stores only private publication approval records; a separate project/service will receive an explicitly approved allowlisted payload in a later milestone.

## Implemented in Milestone 2 foundation

- Initial PostgreSQL schema for organizations, memberships, invoices, document metadata, publication approvals, and audit events.
- Tenant-membership and role-checking RLS helper functions.
- Organization creation RPC that makes the authenticated creator the owner.
- RLS policies for read/write boundaries by organization and role.
- Metadata-only audit triggers for invoice, document, and publication-approval changes.
- API health, identity, organization, and invoice endpoints.
- Frontend Supabase Auth client and authenticated API request helper.
- pgTAP tenant-isolation test covering cross-company reads and writes.

## Not production-ready yet

This is a backend foundation, not a completed production SaaS. The existing React screens still contain prototype/mock state and are not yet wired to the API. There is no finished sign-up/login UI, invitation flow, password recovery UI, secure file upload/download flow, storage bucket policy, production deployment, email configuration, or tested restore process. Do not enter real confidential company information until those parts and the full security test suite are completed.

## Commands

```bash
npm run dev          # frontend
npm run api:dev      # API
npm run api:check    # syntax check for API source
npm run build        # frontend production build
```
