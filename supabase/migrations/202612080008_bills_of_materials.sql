-- Bills of Materials (BOM): component quantities required per one finished-good unit.
create table public.bill_of_material_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  finished_item_id uuid not null,
  component_item_id uuid not null,
  quantity_per_unit numeric(18,6) not null check (quantity_per_unit > 0),
  notes text,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bom_finished_item_same_org_fk foreign key (organization_id, finished_item_id)
    references public.inventory_items(organization_id, id),
  constraint bom_component_item_same_org_fk foreign key (organization_id, component_item_id)
    references public.inventory_items(organization_id, id),
  constraint bom_component_not_output check (finished_item_id <> component_item_id),
  unique (organization_id, finished_item_id, component_item_id)
);
create index bill_of_material_lines_product_idx
  on public.bill_of_material_lines(organization_id, finished_item_id);

create trigger bill_of_material_lines_set_updated_at
before update on public.bill_of_material_lines
for each row execute function private.set_updated_at();

alter table public.bill_of_material_lines enable row level security;
revoke all on public.bill_of_material_lines from anon, authenticated;
grant select on public.bill_of_material_lines to authenticated;

create policy bom_lines_select_member on public.bill_of_material_lines
for select to authenticated using ((select private.is_org_member(organization_id)));

create or replace function public.save_bill_of_material(
  input_organization_id uuid,
  input_finished_item_id uuid,
  input_lines jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  component jsonb;
  parsed_component_id uuid;
  parsed_quantity numeric(18,6);
  saved_count integer := 0;
begin
  if (select auth.uid()) is null
    or not (select private.has_org_role(input_organization_id, array['owner','admin','manager'])) then
    raise exception 'Manager permission required to edit a bill of materials' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.inventory_items
    where organization_id = input_organization_id and id = input_finished_item_id
      and is_active and item_type = 'finished_good'
  ) then
    raise exception 'Select an active finished-good item' using errcode = '22023';
  end if;

  if input_lines is null or jsonb_typeof(input_lines) is distinct from 'array'
    or jsonb_array_length(input_lines) < 1 or jsonb_array_length(input_lines) > 200 then
    raise exception 'A bill of materials requires between 1 and 200 components' using errcode = '22023';
  end if;

  delete from public.bill_of_material_lines
  where organization_id = input_organization_id and finished_item_id = input_finished_item_id;

  for component in select value from jsonb_array_elements(input_lines)
  loop
    begin
      parsed_component_id := (component ->> 'componentItemId')::uuid;
      parsed_quantity := (component ->> 'quantityPerUnit')::numeric;
    exception when others then
      raise exception 'A bill of materials component contains invalid values' using errcode = '22023';
    end;

    if parsed_quantity is null or parsed_quantity <= 0
      or parsed_component_id = input_finished_item_id then
      raise exception 'Component quantities must be positive and a product cannot contain itself' using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.inventory_items
      where organization_id = input_organization_id and id = parsed_component_id
        and is_active and item_type <> 'finished_good'
    ) then
      raise exception 'A component must be an active raw material or traded good' using errcode = '22023';
    end if;

    insert into public.bill_of_material_lines(
      organization_id, finished_item_id, component_item_id, quantity_per_unit, created_by
    ) values (
      input_organization_id, input_finished_item_id, parsed_component_id, parsed_quantity, (select auth.uid())
    );
    saved_count := saved_count + 1;
  end loop;

  return saved_count;
end;
$$;

revoke all on function public.save_bill_of_material(uuid,uuid,jsonb) from public, anon;
grant execute on function public.save_bill_of_material(uuid,uuid,jsonb) to authenticated;
