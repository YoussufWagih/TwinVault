-- Run with `supabase test db` after applying migrations.
begin;
select plan(7);

-- Fixtures are created as the migration/test owner, before switching JWT identity.
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'tenant-a@example.test', '', now(), now(), now()),
  ('20000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'tenant-b@example.test', '', now(), now(), now())
on conflict (id) do nothing;

insert into public.organizations(id, name)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Tenant A'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Tenant B')
on conflict (id) do nothing;

insert into public.organization_memberships(organization_id, user_id, role, status)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '10000000-0000-4000-8000-000000000001', 'owner', 'active'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '20000000-0000-4000-8000-000000000002', 'owner', 'active')
on conflict (organization_id, user_id) do nothing;

insert into public.invoices(id, organization_id, invoice_number, created_by)
values
  ('a0000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A-001', '10000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'B-001', '20000000-0000-4000-8000-000000000002')
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

select is((select count(*)::int from public.invoices), 1, 'Tenant A sees exactly its own invoice');
select is((select count(*)::int from public.invoices where organization_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 0, 'Tenant A cannot read Tenant B invoices');
select is((select count(*)::int from public.organizations), 1, 'Tenant A sees only its own organization');
select is((select count(*)::int from public.organization_memberships), 1, 'Tenant A cannot enumerate Tenant B memberships');
select throws_ok(
  $$insert into public.invoices(organization_id, invoice_number, created_by)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'A-HACK', '10000000-0000-4000-8000-000000000001')$$,
  '42501', null, 'Tenant A cannot insert into Tenant B'
);
select is_empty(
  $$update public.invoices set invoice_number = 'TAKEOVER'
    where organization_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' returning id$$,
  'Tenant A cannot update Tenant B records'
);
select is((select count(*)::int from public.invoices where invoice_number = 'B-001'), 0, 'Tenant B invoice remains invisible after denied writes');

select * from finish();
rollback;
