-- TwinVault Milestone 2: shared PostgreSQL foundation with strict tenant RLS.
-- Apply through Supabase CLI after linking a Supabase project.

create extension if not exists pgcrypto;

create schema if not exists private;

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 160),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'manager', 'employee')),
  status text not null default 'active' check (status in ('active', 'invited', 'suspended')),
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index if not exists organization_memberships_user_id_idx
  on public.organization_memberships(user_id);

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  invoice_number text not null check (char_length(trim(invoice_number)) between 1 and 100),
  invoice_date date,
  buyer_name text,
  supplier_name text,
  factory_name text,
  factory_region text,
  material text,
  sku text,
  unit_cost numeric(14, 4),
  net_spend numeric(16, 2),
  margin_percent numeric(7, 3) check (margin_percent is null or margin_percent between 0 and 100),
  capacity text,
  certifications text[] not null default '{}',
  internships text[] not null default '{}',
  industry text,
  private_tags text[] not null default '{}',
  ocr_notes text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, invoice_number),
  unique (organization_id, id)
);
create index if not exists invoices_org_date_idx
  on public.invoices(organization_id, invoice_date desc);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  invoice_id uuid,
  storage_path text not null unique,
  original_filename text not null,
  content_type text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 26214400),
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  constraint documents_invoice_same_org_fk
    foreign key (organization_id, invoice_id)
    references public.invoices(organization_id, id) on delete restrict
);
create index if not exists documents_org_idx on public.documents(organization_id);

create table if not exists public.publication_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  approved_by uuid not null default auth.uid() references auth.users(id),
  approved_payload jsonb not null check (
    jsonb_typeof(approved_payload) = 'object'
    and approved_payload <> '{}'::jsonb
    and (approved_payload - array['company_name','location','industry','materials','capacity','certifications','internships','approval_date']) = '{}'::jsonb
  ),
  external_public_id text,
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists publication_approvals_org_idx
  on public.publication_approvals(organization_id, created_at desc);

create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  changed_fields text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists audit_events_org_created_idx
  on public.audit_events(organization_id, created_at desc);

-- Security-definer helpers avoid recursive membership-table RLS checks.
create or replace function private.is_org_member(target_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_memberships m
    where m.organization_id = target_org_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  );
$$;

create or replace function private.has_org_role(target_org_id uuid, allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_memberships m
    where m.organization_id = target_org_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and m.role = any(allowed_roles)
  );
$$;

revoke all on function private.is_org_member(uuid) from public, anon;
revoke all on function private.has_org_role(uuid, text[]) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.is_org_member(uuid) to authenticated;
grant execute on function private.has_org_role(uuid, text[]) to authenticated;

-- Called with the authenticated user's JWT through the custom API.
create or replace function public.create_organization_for_current_user(organization_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  new_organization_id uuid;
begin
  if caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if organization_name is null or char_length(trim(organization_name)) not between 2 and 160 then
    raise exception 'Organization name must be between 2 and 160 characters' using errcode = '22023';
  end if;

  insert into public.organizations(name)
  values (trim(organization_name))
  returning id into new_organization_id;

  insert into public.organization_memberships(organization_id, user_id, role, status)
  values (new_organization_id, caller_id, 'owner', 'active');

  return new_organization_id;
end;
$$;
revoke all on function public.create_organization_for_current_user(text) from public, anon;
grant execute on function public.create_organization_for_current_user(text) to authenticated;

-- Record metadata-only audit events. Do not copy invoice values into the audit log.
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger organizations_set_updated_at
before update on public.organizations
for each row execute function private.set_updated_at();

create trigger invoices_set_updated_at
before update on public.invoices
for each row execute function private.set_updated_at();

create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_data jsonb;
  old_data jsonb;
  new_data jsonb;
  org_id uuid;
  record_id text;
  changed text[];
begin
  if tg_op = 'DELETE' then
    old_data := to_jsonb(old);
    row_data := old_data;
  elsif tg_op = 'UPDATE' then
    old_data := to_jsonb(old);
    new_data := to_jsonb(new);
    row_data := new_data;
  else
    new_data := to_jsonb(new);
    row_data := new_data;
  end if;

  org_id := (row_data ->> 'organization_id')::uuid;
  record_id := row_data ->> 'id';

  if tg_op = 'INSERT' then
    select coalesce(array_agg(key order by key), '{}') into changed from jsonb_object_keys(new_data) as fields(key);
  elsif tg_op = 'DELETE' then
    select coalesce(array_agg(key order by key), '{}') into changed from jsonb_object_keys(old_data) as fields(key);
  else
    select coalesce(array_agg(n.key order by n.key), '{}') into changed
    from jsonb_each(new_data) n
    join jsonb_each(old_data) o using (key)
    where n.value is distinct from o.value;
  end if;

  insert into public.audit_events(organization_id, actor_user_id, action, entity_type, entity_id, changed_fields)
  values (org_id, auth.uid(), lower(tg_op), tg_table_name, record_id, changed);

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.audit_row_change() from public, anon, authenticated;

create trigger invoices_audit_change
after insert or update or delete on public.invoices
for each row execute function private.audit_row_change();

create trigger documents_audit_change
after insert or update or delete on public.documents
for each row execute function private.audit_row_change();

create trigger publication_approvals_audit_change
after insert on public.publication_approvals
for each row execute function private.audit_row_change();

-- Enable RLS and explicitly grant only the required operations.
alter table public.organizations enable row level security;
alter table public.organization_memberships enable row level security;
alter table public.invoices enable row level security;
alter table public.documents enable row level security;
alter table public.publication_approvals enable row level security;
alter table public.audit_events enable row level security;

revoke all on public.organizations, public.organization_memberships, public.invoices,
  public.documents, public.publication_approvals, public.audit_events from anon, authenticated;

grant select on public.organizations to authenticated;
grant select on public.organization_memberships to authenticated;
grant select, insert, update, delete on public.invoices to authenticated;
grant select, insert, delete on public.documents to authenticated;
grant select, insert on public.publication_approvals to authenticated;
grant select on public.audit_events to authenticated;

create policy organizations_select_member
on public.organizations for select to authenticated
using ((select private.is_org_member(id)));

create policy memberships_select_self_or_admin
on public.organization_memberships for select to authenticated
using (
  user_id = (select auth.uid())
  or (select private.has_org_role(organization_id, array['owner','admin','manager']))
);

create policy invoices_select_member
on public.invoices for select to authenticated
using ((select private.is_org_member(organization_id)));

create policy invoices_insert_member
on public.invoices for insert to authenticated
with check (
  (select private.is_org_member(organization_id))
  and created_by = (select auth.uid())
);

create policy invoices_update_manager
on public.invoices for update to authenticated
using ((select private.has_org_role(organization_id, array['owner','admin','manager'])))
with check ((select private.has_org_role(organization_id, array['owner','admin','manager'])));

create policy invoices_delete_admin
on public.invoices for delete to authenticated
using ((select private.has_org_role(organization_id, array['owner','admin'])));

create policy documents_select_member
on public.documents for select to authenticated
using ((select private.is_org_member(organization_id)));

create policy documents_insert_member
on public.documents for insert to authenticated
with check (
  (select private.is_org_member(organization_id))
  and uploaded_by = (select auth.uid())
);

create policy documents_delete_manager
on public.documents for delete to authenticated
using ((select private.has_org_role(organization_id, array['owner','admin','manager'])));

create policy publication_approvals_select_manager
on public.publication_approvals for select to authenticated
using ((select private.has_org_role(organization_id, array['owner','admin','manager'])));

create policy publication_approvals_insert_manager
on public.publication_approvals for insert to authenticated
with check (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and approved_by = (select auth.uid())
);

create policy audit_events_select_manager
on public.audit_events for select to authenticated
using ((select private.has_org_role(organization_id, array['owner','admin','manager'])));

-- Public Index data is intentionally NOT stored in this database. Only private
-- approval records are kept here; a separate publication service/project will
-- later accept the approved allowlisted payload.
