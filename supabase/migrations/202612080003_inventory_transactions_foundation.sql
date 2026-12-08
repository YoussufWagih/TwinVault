-- TwinVault: shared inventory, transactions, and multi-location foundation.
-- Stock balances are derived from the append-only stock_movements ledger.
-- This migration creates the secure data model; posting workflows are added by the API layer.

create table public.business_partners (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 200),
  partner_type text not null check (partner_type in ('supplier', 'customer', 'both')),
  email text,
  phone text,
  address text,
  tax_identifier text,
  notes text,
  is_active boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index business_partners_org_name_idx on public.business_partners(organization_id, name);

create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  sku text,
  name text not null check (char_length(trim(name)) between 1 and 200),
  item_type text not null check (item_type in ('raw_material', 'finished_good', 'traded_good')),
  base_unit text not null check (char_length(trim(base_unit)) between 1 and 32),
  description text,
  reorder_level numeric(18, 4) not null default 0 check (reorder_level >= 0),
  is_active boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint inventory_items_org_sku_unique unique (organization_id, sku)
);
create index inventory_items_org_name_idx on public.inventory_items(organization_id, name);

create table public.storage_locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 160),
  location_type text not null default 'warehouse'
    check (location_type in ('warehouse', 'factory', 'retail', 'port', 'other')),
  address text,
  is_active boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table public.business_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  transaction_type text not null
    check (transaction_type in ('purchase', 'sale', 'transfer', 'adjustment', 'production')),
  status text not null default 'draft' check (status in ('draft', 'posted', 'void')),
  reference_number text,
  transaction_date date not null default current_date,
  partner_id uuid,
  source_location_id uuid,
  destination_location_id uuid,
  currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$'),
  notes text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint business_transactions_partner_same_org_fk
    foreign key (organization_id, partner_id)
    references public.business_partners(organization_id, id),
  constraint business_transactions_source_location_same_org_fk
    foreign key (organization_id, source_location_id)
    references public.storage_locations(organization_id, id),
  constraint business_transactions_destination_location_same_org_fk
    foreign key (organization_id, destination_location_id)
    references public.storage_locations(organization_id, id),
  constraint business_transactions_distinct_transfer_locations
    check (source_location_id is null or destination_location_id is null or source_location_id <> destination_location_id)
);
create index business_transactions_org_date_idx
  on public.business_transactions(organization_id, transaction_date desc, created_at desc);

create table public.business_transaction_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  transaction_id uuid not null,
  item_id uuid not null,
  quantity numeric(18, 4) not null check (quantity > 0),
  unit_price numeric(18, 4) check (unit_price is null or unit_price >= 0),
  line_total numeric(18, 2) check (line_total is null or line_total >= 0),
  notes text,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint business_transaction_lines_transaction_same_org_fk
    foreign key (organization_id, transaction_id)
    references public.business_transactions(organization_id, id) on delete cascade,
  constraint business_transaction_lines_item_same_org_fk
    foreign key (organization_id, item_id)
    references public.inventory_items(organization_id, id)
);
create index business_transaction_lines_transaction_idx
  on public.business_transaction_lines(organization_id, transaction_id);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  transaction_id uuid,
  transaction_line_id uuid,
  item_id uuid not null,
  location_id uuid not null,
  quantity_delta numeric(18, 4) not null check (quantity_delta <> 0),
  unit_cost numeric(18, 4) check (unit_cost is null or unit_cost >= 0),
  movement_reason text not null
    check (movement_reason in ('purchase_received', 'sale_dispatched', 'transfer_in', 'transfer_out',
      'production_consumed', 'production_output', 'adjustment', 'customer_return', 'supplier_return')),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  constraint stock_movements_transaction_same_org_fk
    foreign key (organization_id, transaction_id)
    references public.business_transactions(organization_id, id),
  constraint stock_movements_line_same_org_fk
    foreign key (organization_id, transaction_line_id)
    references public.business_transaction_lines(organization_id, id),
  constraint stock_movements_item_same_org_fk
    foreign key (organization_id, item_id)
    references public.inventory_items(organization_id, id),
  constraint stock_movements_location_same_org_fk
    foreign key (organization_id, location_id)
    references public.storage_locations(organization_id, id)
);
create index stock_movements_balance_idx
  on public.stock_movements(organization_id, item_id, location_id, created_at);
create index stock_movements_org_created_at_idx
  on public.stock_movements(organization_id, created_at desc);

-- Keep update timestamps consistent with the existing organization/invoice pattern.
create trigger business_partners_set_updated_at
before update on public.business_partners
for each row execute function private.set_updated_at();

create trigger inventory_items_set_updated_at
before update on public.inventory_items
for each row execute function private.set_updated_at();

create trigger storage_locations_set_updated_at
before update on public.storage_locations
for each row execute function private.set_updated_at();

create trigger business_transactions_set_updated_at
before update on public.business_transactions
for each row execute function private.set_updated_at();

-- Stock movements are an append-only ledger. Authenticated clients cannot edit
-- or delete movements; a trusted posting function will create them atomically.
alter table public.business_partners enable row level security;
alter table public.inventory_items enable row level security;
alter table public.storage_locations enable row level security;
alter table public.business_transactions enable row level security;
alter table public.business_transaction_lines enable row level security;
alter table public.stock_movements enable row level security;

revoke all on public.business_partners, public.inventory_items, public.storage_locations,
  public.business_transactions, public.business_transaction_lines, public.stock_movements
  from anon, authenticated;

grant select, insert, update on public.business_partners to authenticated;
grant select, insert, update on public.inventory_items to authenticated;
grant select, insert, update on public.storage_locations to authenticated;
grant select, insert, update on public.business_transactions to authenticated;
grant select, insert, update on public.business_transaction_lines to authenticated;
grant select on public.stock_movements to authenticated;

create policy business_partners_select_member on public.business_partners
for select to authenticated using ((select private.is_org_member(organization_id)));
create policy business_partners_insert_member on public.business_partners
for insert to authenticated with check (
  (select private.is_org_member(organization_id)) and created_by = (select auth.uid())
);
create policy business_partners_update_manager on public.business_partners
for update to authenticated
using ((select private.has_org_role(organization_id, array['owner','admin','manager'])))
with check ((select private.has_org_role(organization_id, array['owner','admin','manager'])));

create policy inventory_items_select_member on public.inventory_items
for select to authenticated using ((select private.is_org_member(organization_id)));
create policy inventory_items_insert_member on public.inventory_items
for insert to authenticated with check (
  (select private.is_org_member(organization_id)) and created_by = (select auth.uid())
);
create policy inventory_items_update_manager on public.inventory_items
for update to authenticated
using ((select private.has_org_role(organization_id, array['owner','admin','manager'])))
with check ((select private.has_org_role(organization_id, array['owner','admin','manager'])));

create policy storage_locations_select_member on public.storage_locations
for select to authenticated using ((select private.is_org_member(organization_id)));
create policy storage_locations_insert_member on public.storage_locations
for insert to authenticated with check (
  (select private.is_org_member(organization_id)) and created_by = (select auth.uid())
);
create policy storage_locations_update_manager on public.storage_locations
for update to authenticated
using ((select private.has_org_role(organization_id, array['owner','admin','manager'])))
with check ((select private.has_org_role(organization_id, array['owner','admin','manager'])));

create policy business_transactions_select_member on public.business_transactions
for select to authenticated using ((select private.is_org_member(organization_id)));
create policy business_transactions_insert_member on public.business_transactions
for insert to authenticated with check (
  (select private.is_org_member(organization_id))
  and created_by = (select auth.uid())
  and status = 'draft'
);
create policy business_transactions_update_manager on public.business_transactions
for update to authenticated
using (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and status = 'draft'
)
with check (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and status = 'draft'
);

create policy business_transaction_lines_select_member on public.business_transaction_lines
for select to authenticated using ((select private.is_org_member(organization_id)));
create policy business_transaction_lines_insert_member on public.business_transaction_lines
for insert to authenticated with check (
  (select private.is_org_member(organization_id))
  and exists (
    select 1 from public.business_transactions t
    where t.id = transaction_id and t.organization_id = business_transaction_lines.organization_id
      and t.status = 'draft'
  )
);
create policy business_transaction_lines_update_manager on public.business_transaction_lines
for update to authenticated
using (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and exists (
    select 1 from public.business_transactions t
    where t.id = transaction_id and t.organization_id = business_transaction_lines.organization_id
      and t.status = 'draft'
  )
)
with check (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and exists (
    select 1 from public.business_transactions t
    where t.id = transaction_id and t.organization_id = business_transaction_lines.organization_id
      and t.status = 'draft'
  )
);

create policy stock_movements_select_member on public.stock_movements
for select to authenticated using ((select private.is_org_member(organization_id)));

-- No DELETE policies are granted for catalog, locations, transactions, or lines:
-- records are retained for auditability. Deactivate catalog/location records instead.
