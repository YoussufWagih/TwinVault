-- Manufacturing production orders: consume component stock and receive finished goods.
-- Production movements are linked to an immutable production order, not a purchase/sale transaction.

create table public.production_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_number text,
  status text not null default 'draft' check (status in ('draft', 'posted', 'void')),
  production_date date not null default current_date,
  batch_number text,
  source_location_id uuid not null,
  output_location_id uuid not null,
  finished_item_id uuid not null,
  planned_quantity numeric(18,4) not null check (planned_quantity > 0),
  produced_quantity numeric(18,4) not null check (produced_quantity > 0),
  notes text,
  created_by uuid not null default auth.uid() references auth.users(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, order_number),
  constraint production_orders_source_location_same_org_fk
    foreign key (organization_id, source_location_id)
    references public.storage_locations(organization_id, id),
  constraint production_orders_output_location_same_org_fk
    foreign key (organization_id, output_location_id)
    references public.storage_locations(organization_id, id),
  constraint production_orders_finished_item_same_org_fk
    foreign key (organization_id, finished_item_id)
    references public.inventory_items(organization_id, id)
);
create index production_orders_org_date_idx
  on public.production_orders(organization_id, production_date desc, created_at desc);

create table public.production_order_materials (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  production_order_id uuid not null,
  item_id uuid not null,
  quantity_consumed numeric(18,4) not null check (quantity_consumed > 0),
  unit_cost numeric(18,4) check (unit_cost is null or unit_cost >= 0),
  notes text,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint production_materials_order_same_org_fk
    foreign key (organization_id, production_order_id)
    references public.production_orders(organization_id, id) on delete cascade,
  constraint production_materials_item_same_org_fk
    foreign key (organization_id, item_id)
    references public.inventory_items(organization_id, id)
);
create index production_materials_order_idx
  on public.production_order_materials(organization_id, production_order_id);

alter table public.stock_movements
  add column production_order_id uuid,
  add column production_order_material_id uuid,
  add constraint stock_movements_production_order_same_org_fk
    foreign key (organization_id, production_order_id)
    references public.production_orders(organization_id, id),
  add constraint stock_movements_production_material_same_org_fk
    foreign key (organization_id, production_order_material_id)
    references public.production_order_materials(organization_id, id);

create index stock_movements_production_order_idx
  on public.stock_movements(organization_id, production_order_id);

create trigger production_orders_set_updated_at
before update on public.production_orders
for each row execute function private.set_updated_at();

alter table public.production_orders enable row level security;
alter table public.production_order_materials enable row level security;

revoke all on public.production_orders, public.production_order_materials from anon, authenticated;
grant select, insert, update on public.production_orders to authenticated;
grant select, insert, update on public.production_order_materials to authenticated;

create policy production_orders_select_member on public.production_orders
for select to authenticated using ((select private.is_org_member(organization_id)));
create policy production_orders_insert_member on public.production_orders
for insert to authenticated with check (
  (select private.is_org_member(organization_id))
  and created_by = (select auth.uid())
  and status = 'draft'
);
create policy production_orders_update_manager on public.production_orders
for update to authenticated
using (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and status = 'draft'
)
with check (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and status = 'draft'
);

create policy production_materials_select_member on public.production_order_materials
for select to authenticated using ((select private.is_org_member(organization_id)));
create policy production_materials_insert_member on public.production_order_materials
for insert to authenticated with check (
  (select private.is_org_member(organization_id))
  and exists (
    select 1 from public.production_orders p
    where p.id = production_order_id
      and p.organization_id = production_order_materials.organization_id
      and p.status = 'draft'
  )
);
create policy production_materials_update_manager on public.production_order_materials
for update to authenticated
using (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and exists (
    select 1 from public.production_orders p
    where p.id = production_order_id
      and p.organization_id = production_order_materials.organization_id
      and p.status = 'draft'
  )
)
with check (
  (select private.has_org_role(organization_id, array['owner','admin','manager']))
  and exists (
    select 1 from public.production_orders p
    where p.id = production_order_id
      and p.organization_id = production_order_materials.organization_id
      and p.status = 'draft'
  )
);

create or replace function public.create_production_order(
  input_organization_id uuid,
  input_order_number text,
  input_production_date date,
  input_batch_number text,
  input_source_location_id uuid,
  input_output_location_id uuid,
  input_finished_item_id uuid,
  input_planned_quantity numeric,
  input_produced_quantity numeric,
  input_notes text,
  input_materials jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_order_id uuid;
  material jsonb;
  parsed_item_id uuid;
  parsed_quantity numeric(18,4);
  parsed_unit_cost numeric(18,4);
begin
  if (select auth.uid()) is null
    or not (select private.is_org_member(input_organization_id)) then
    raise exception 'Organization membership required' using errcode = '42501';
  end if;

  if input_planned_quantity is null or input_planned_quantity <= 0
    or input_produced_quantity is null or input_produced_quantity <= 0 then
    raise exception 'Planned and produced quantities must be positive' using errcode = '22023';
  end if;

  if input_materials is null or jsonb_typeof(input_materials) is distinct from 'array' then
    raise exception 'Production materials must be provided as an array' using errcode = '22023';
  end if;
  if jsonb_array_length(input_materials) < 1 or jsonb_array_length(input_materials) > 200 then
    raise exception 'A production order must contain between 1 and 200 material lines' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.storage_locations
    where id = input_source_location_id and organization_id = input_organization_id and is_active
  ) or not exists (
    select 1 from public.storage_locations
    where id = input_output_location_id and organization_id = input_organization_id and is_active
  ) then
    raise exception 'Select active source and output locations' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.inventory_items
    where id = input_finished_item_id and organization_id = input_organization_id
      and is_active and item_type = 'finished_good'
  ) then
    raise exception 'The output item must be an active finished good' using errcode = '22023';
  end if;

  insert into public.production_orders(
    organization_id, order_number, production_date, batch_number, source_location_id,
    output_location_id, finished_item_id, planned_quantity, produced_quantity, notes, created_by
  ) values (
    input_organization_id, nullif(trim(input_order_number), ''),
    coalesce(input_production_date, current_date), nullif(trim(input_batch_number), ''),
    input_source_location_id, input_output_location_id, input_finished_item_id,
    input_planned_quantity, input_produced_quantity, nullif(trim(input_notes), ''), (select auth.uid())
  )
  returning id into new_order_id;

  for material in select value from jsonb_array_elements(input_materials)
  loop
    begin
      parsed_item_id := (material ->> 'itemId')::uuid;
      parsed_quantity := (material ->> 'quantityConsumed')::numeric;
      parsed_unit_cost := nullif(material ->> 'unitCost', '')::numeric;
    exception when others then
      raise exception 'A production material line contains invalid values' using errcode = '22023';
    end;

    if parsed_quantity is null or parsed_quantity <= 0
      or (parsed_unit_cost is not null and parsed_unit_cost < 0) then
      raise exception 'Material quantities must be positive and unit costs cannot be negative' using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.inventory_items
      where id = parsed_item_id and organization_id = input_organization_id
        and is_active and id <> input_finished_item_id
    ) then
      raise exception 'A material line references an inactive, unavailable, or invalid item' using errcode = '22023';
    end if;

    insert into public.production_order_materials(
      organization_id, production_order_id, item_id, quantity_consumed, unit_cost
    ) values (
      input_organization_id, new_order_id, parsed_item_id, parsed_quantity, parsed_unit_cost
    );
  end loop;

  return new_order_id;
end;
$$;

revoke all on function public.create_production_order(uuid,text,date,text,uuid,uuid,uuid,numeric,numeric,text,jsonb)
  from public, anon;
grant execute on function public.create_production_order(uuid,text,date,text,uuid,uuid,uuid,numeric,numeric,text,jsonb)
  to authenticated;

create or replace function public.post_production_order(target_production_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  production public.production_orders%rowtype;
  material_line public.production_order_materials%rowtype;
  stock_check record;
  available_quantity numeric(18,4);
  all_costs_known boolean;
  total_material_cost numeric(18,4);
  output_unit_cost numeric(18,4);
  movement_count integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into production
  from public.production_orders
  where id = target_production_order_id
  for update;

  if not found then
    raise exception 'Production order not found' using errcode = 'P0002';
  end if;

  if not (select private.has_org_role(production.organization_id, array['owner','admin','manager'])) then
    raise exception 'Insufficient permissions to post this production order' using errcode = '42501';
  end if;

  if production.status <> 'draft' then
    raise exception 'Only draft production orders can be posted' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.storage_locations
    where id = production.source_location_id and organization_id = production.organization_id and is_active
  ) or not exists (
    select 1 from public.storage_locations
    where id = production.output_location_id and organization_id = production.organization_id and is_active
  ) then
    raise exception 'A production location is inactive or unavailable' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.inventory_items
    where id = production.finished_item_id and organization_id = production.organization_id
      and is_active and item_type = 'finished_good'
  ) then
    raise exception 'The output item is no longer an active finished good' using errcode = '22023';
  end if;

  if production.produced_quantity <= 0 then
    raise exception 'Produced quantity must be positive' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.production_order_materials
    where organization_id = production.organization_id
      and production_order_id = production.id
  ) then
    raise exception 'A production order must contain material lines' using errcode = '22023';
  end if;

  for stock_check in
    select item_id, sum(quantity_consumed) as required_quantity
    from public.production_order_materials
    where organization_id = production.organization_id
      and production_order_id = production.id
    group by item_id
    order by item_id
  loop
    perform pg_advisory_xact_lock(hashtextextended(
      production.organization_id::text || ':' || stock_check.item_id::text || ':' || production.source_location_id::text, 0
    ));

    select coalesce(sum(quantity_delta), 0) into available_quantity
    from public.stock_movements
    where organization_id = production.organization_id
      and item_id = stock_check.item_id and location_id = production.source_location_id;

    if available_quantity < stock_check.required_quantity then
      raise exception 'Insufficient stock for production material % (available %, required %)',
        stock_check.item_id, available_quantity, stock_check.required_quantity using errcode = '22023';
    end if;
  end loop;

  select bool_and(unit_cost is not null), coalesce(sum(quantity_consumed * unit_cost), 0)
    into all_costs_known, total_material_cost
  from public.production_order_materials
  where organization_id = production.organization_id
    and production_order_id = production.id;

  if all_costs_known then
    output_unit_cost := total_material_cost / production.produced_quantity;
  else
    output_unit_cost := null;
  end if;

  for material_line in
    select * from public.production_order_materials
    where organization_id = production.organization_id
      and production_order_id = production.id
    order by item_id, id
  loop
    insert into public.stock_movements(
      organization_id, production_order_id, production_order_material_id,
      item_id, location_id, quantity_delta, unit_cost, movement_reason, created_by
    ) values (
      production.organization_id, production.id, material_line.id,
      material_line.item_id, production.source_location_id, -material_line.quantity_consumed,
      material_line.unit_cost, 'production_consumed', (select auth.uid())
    );
    movement_count := movement_count + 1;
  end loop;

  insert into public.stock_movements(
    organization_id, production_order_id, item_id, location_id,
    quantity_delta, unit_cost, movement_reason, created_by
  ) values (
    production.organization_id, production.id, production.finished_item_id,
    production.output_location_id, production.produced_quantity,
    output_unit_cost, 'production_output', (select auth.uid())
  );
  movement_count := movement_count + 1;

  update public.production_orders
  set status = 'posted', posted_at = now(), updated_at = now()
  where id = production.id and organization_id = production.organization_id;

  return jsonb_build_object(
    'productionOrderId', production.id,
    'status', 'posted',
    'stockMovementsCreated', movement_count,
    'outputUnitCost', output_unit_cost
  );
end;
$$;

revoke all on function public.post_production_order(uuid) from public, anon;
grant execute on function public.post_production_order(uuid) to authenticated;
