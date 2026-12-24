-- Opening counts are initial quantities, not purchases or stock valuation.
alter table public.stock_movements
  drop constraint stock_movements_movement_reason_check,
  add constraint stock_movements_movement_reason_check check (
    movement_reason in ('purchase_received', 'sale_dispatched', 'transfer_in', 'transfer_out',
      'production_consumed', 'production_output', 'adjustment', 'customer_return', 'supplier_return',
      'transaction_reversal', 'opening_count')
  );

create function public.record_opening_stock(
  input_organization_id uuid, input_item_id uuid, input_location_id uuid, input_quantity numeric
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  tx_id uuid;
  line_id uuid;
begin
  if actor is null or not (select private.has_org_role(input_organization_id, array['owner','admin','manager'])) then
    raise exception 'Only inventory managers can record opening stock' using errcode = '42501';
  end if;
  if input_quantity is null or not (input_quantity between 0.0001 and 999999999.9999)
      or input_quantity <> round(input_quantity, 4) then
    raise exception 'Enter a positive quantity with up to four decimal places' using errcode = '22023';
  end if;

  -- A movement takes a key-share lock on this item via its immediate FK.
  -- Take the conflicting item lock before checking history. Simultaneous
  -- opening counts and ordinary stock writers cannot slip past the check.
  perform 1 from public.inventory_items
    where id = input_item_id and organization_id = input_organization_id and is_active
    for update;
  if not found then
    raise exception 'Select an active item in this workspace' using errcode = '22023';
  end if;
  perform 1 from public.storage_locations
    where id = input_location_id and organization_id = input_organization_id and is_active
    for share;
  if not found then
    raise exception 'Select an active location in this workspace' using errcode = '22023';
  end if;

  -- Fully reversed opening counts are allowed to be corrected, provided
  -- no purchase, sale, transfer, production or other movement has occurred.
  if exists (
    select 1 from public.stock_movements m
    left join public.business_transactions t
      on t.organization_id = m.organization_id and t.id = m.transaction_id
    where m.organization_id = input_organization_id and m.item_id = input_item_id
      and m.location_id = input_location_id
      and (m.movement_reason not in ('opening_count', 'transaction_reversal')
        or t.status is distinct from 'void'
        or t.reference_number is distinct from 'OPENING-STOCK')
  ) then
    raise exception 'This item already has stock history at that location' using errcode = '23505';
  end if;

  insert into public.business_transactions (organization_id, transaction_type, status,
    destination_location_id, reference_number, notes, created_by)
  values (input_organization_id, 'adjustment', 'posted', input_location_id,
    'OPENING-STOCK', 'Initial physical stock count; no purchase or valuation.', actor) returning id into tx_id;

  insert into public.business_transaction_lines (organization_id, transaction_id, item_id, quantity)
  values (input_organization_id, tx_id, input_item_id, input_quantity) returning id into line_id;

  insert into public.stock_movements (organization_id, transaction_id, transaction_line_id,
    item_id, location_id, quantity_delta, movement_reason, created_by)
  values (input_organization_id, tx_id, line_id, input_item_id, input_location_id,
    input_quantity, 'opening_count', actor);

  insert into public.audit_events (organization_id, actor_user_id, action, entity_type, entity_id, changed_fields)
    values (input_organization_id, actor, 'post_opening_stock', 'business_transaction', tx_id::text, array['stock_movements']);

  return tx_id;
end;
$$;

revoke all on function public.record_opening_stock(uuid,uuid,uuid,numeric) from public, anon;
grant execute on function public.record_opening_stock(uuid,uuid,uuid,numeric) to authenticated;
