# TwinVault Milestone 2 — Cloud Backend Foundation

This is the original foundation plan. For current progress and remaining checks, see [the private pilot checklist](PILOT.md).

## Agreed deployment choice

- Managed cloud hosting.
- Supabase Auth and PostgreSQL.
- A custom Node/Express API between the browser and business data.
- Shared PostgreSQL for the first release, with strict Row-Level Security (RLS) tenant isolation.
- Dedicated Supabase projects can be considered for enterprise clients later.
- Public Index remains a separate data store and publication service; no direct private-database reads.

## Security design

1. The frontend uses Supabase Auth for identity only.
2. The frontend sends the access token to the API as a bearer token.
3. The API validates the token with `auth.getUser(token)`.
4. The API creates a Supabase client carrying the user's JWT and the publishable/anon key. It does not use a service-role key, so PostgreSQL RLS remains active.
5. Each tenant-owned table includes `organization_id` and has RLS policies.
6. Role checks are based on server-controlled membership rows, not user-editable metadata.
7. The organization-creation RPC derives the owner from `auth.uid()`; callers cannot nominate a different owner.
8. Audit events store action/entity/changed-field metadata, not invoice values.

## Database objects

- `organizations`
- `organization_memberships`
- `invoices`
- `documents` (metadata only; actual private object storage is not configured yet)
- `publication_approvals` (private approval log only)
- `audit_events`
- `private.is_org_member()` and `private.has_org_role()`
- `public.create_organization_for_current_user()`

## API routes

- `GET /health` — public health status.
- `GET /api/v1/me` — authenticated user identity.
- `GET /api/v1/organizations` — organizations where the user has an active membership.
- `POST /api/v1/organizations` — create an organization; caller becomes owner.
- `GET /api/v1/invoices` — list invoices visible under RLS.
- `POST /api/v1/invoices` — create an invoice; RLS verifies membership and creator identity.

## Required next steps

1. Create a Supabase development project and apply the migration.
2. Run pgTAP tenant-isolation tests and resolve any failures.
3. Add login, registration, password recovery, and organization onboarding screens.
4. Replace mock Internal Vault records with API-backed data.
5. Configure a private Storage bucket and policies; add upload/download routes.
6. Add invitation and role-management flows.
7. Implement server-side publication approval and a separate Public Index publishing endpoint.
8. Deploy API and frontend to managed hosting with separate development/staging/production secrets.
9. Complete authorization, file-access, backup/restore, and cross-tenant penetration tests before real client data.

## Current limitations

No Supabase project credentials are configured in this repository. The migration and API have not been executed against a live Supabase project. The database test has been authored but not run. No production deployment or end-to-end browser test has been performed.
