-- Atomic posting for purchase receipts, sales dispatches, and warehouse transfers.
-- Posting is manager-controlled and writes immutable stock movements in one transaction.

create or replace function public.post_business_transaction(target_transaction_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  tx public.business_transactions%rowtype;
  line public.business_transaction_lines%rowtype;
  stock_check record;
  item_is_active boolean;
  partner_type text;
  available_quantity numeric(18,4);
  line_count integer := 0;
  movement_count integer := 0;
  required_location uuid;
  signed_quantity numeric(18,4);
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into tx
  from public.business_transactions
  where id = target_transaction_id
  for update;

  if not found then
    raise exception 'Transaction not found' using errcode = 'P0002';
  end if;

  if not (select private.has_org_role(tx.organization_id, array['owner','admin','manager'])) then
    raise exception 'Insufficient permissions to post this transaction' using errcode = '42501';
  end if;

  if tx.status <> 'draft' then
    raise exception 'Only draft transactions can be posted' using errcode = '22023';
  end if;

  select count(*) into line_count
  from public.business_transaction_lines
  where organization_id = tx.organization_id and transaction_id = tx.id;

  if line_count = 0 then
    raise exception 'A transaction must contain at least one line' using errcode = '22023';
  end if;

  if tx.transaction_type not in ('purchase', 'sale', 'transfer') then
    raise exception 'This transaction type is not enabled for posting yet' using errcode = '22023';
  end if;

  if tx.transaction_type = 'purchase' then
    if tx.destination_location_id is null then
      raise exception 'Select the receiving location before posting a purchase' using errcode = '22023';
    end if;
    select p.partner_type into partner_type
    from public.business_partners p
    where id = tx.partner_id and organization_id = tx.organization_id and is_active;
    if tx.partner_id is null or partner_type is null or partner_type not in ('supplier','both') then
      raise exception 'A valid active supplier is required' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.storage_locations
      where id = tx.destination_location_id and organization_id = tx.organization_id and is_active
    ) then
      raise exception 'The receiving location is unavailable' using errcode = '22023';
    end if;
  elsif tx.transaction_type = 'sale' then
    if tx.source_location_id is null then
      raise exception 'Select the dispatch location before posting a sale' using errcode = '22023';
    end if;
    select partner_type into partner_type
    from public.business_partners
    where id = tx.partner_id and organization_id = tx.organization_id and is_active;
    if tx.partner_id is null or partner_type is null or partner_type not in ('customer','both') then
      raise exception 'A valid active customer is required' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.storage_locations
      where id = tx.source_location_id and organization_id = tx.organization_id and is_active
    ) then
      raise exception 'The dispatch location is unavailable' using errcode = '22023';
    end if;
  else
    if tx.source_location_id is null or tx.destination_location_id is null
      or tx.source_location_id = tx.destination_location_id then
      raise exception 'Select two different transfer locations' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.storage_locations
      where id in (tx.source_location_id, tx.destination_location_id)
        and organization_id = tx.organization_id and is_active
      group by organization_id
      having count(*) = 2
    ) then
      raise exception 'Both transfer locations must be active' using errcode = '22023';
    end if;
  end if;

  -- Serialize posting per affected source item/location and validate the
  -- aggregate quantity, so duplicate lines cannot oversell the same stock.
  if tx.transaction_type in ('sale','transfer') then
    for stock_check in
      select item_id, sum(quantity) as required_quantity
      from public.business_transaction_lines
      where organization_id = tx.organization_id and transaction_id = tx.id
      group by item_id
      order by item_id
    loop
      perform pg_advisory_xact_lock(hashtextextended(
        tx.organization_id::text || ':' || stock_check.item_id::text || ':' || tx.source_location_id::text, 0
      ));
      select coalesce(sum(quantity_delta), 0) into available_quantity
      from public.stock_movements
      where organization_id = tx.organization_id
        and item_id = stock_check.item_id and location_id = tx.source_location_id;

      if available_quantity < stock_check.required_quantity then
        raise exception 'Insufficient stock for item % at the selected location (available %, required %)',
          stock_check.item_id, available_quantity, stock_check.required_quantity using errcode = '22023';
      end if;
    end loop;
  end if;

  for line in
    select * from public.business_transaction_lines
    where organization_id = tx.organization_id and transaction_id = tx.id
    order by item_id, id
  loop
    select is_active into item_is_active
    from public.inventory_items
    where id = line.item_id and organization_id = tx.organization_id;

    if coalesce(item_is_active, false) = false then
      raise exception 'A transaction line references an inactive or missing item' using errcode = '22023';
    end if;

    if tx.transaction_type in ('sale','transfer') then
      required_location := tx.source_location_id;
      perform pg_advisory_xact_lock(hashtextextended(
        tx.organization_id::text || ':' || line.item_id::text || ':' || required_location::text, 0
      ));
      select coalesce(sum(quantity_delta), 0) into available_quantity
      from public.stock_movements
      where organization_id = tx.organization_id
        and item_id = line.item_id and location_id = required_location;

      if available_quantity < line.quantity then
        raise exception 'Insufficient stock for item % at the selected location (available %, required %)',
          line.item_id, available_quantity, line.quantity using errcode = '22023';
      end if;
    end if;
  end loop;

  for line in
    select * from public.business_transaction_lines
    where organization_id = tx.organization_id and transaction_id = tx.id
    order by item_id, id
  loop
    if tx.transaction_type = 'purchase' then
      insert into public.stock_movements(
        organization_id, transaction_id, transaction_line_id, item_id, location_id,
        quantity_delta, unit_cost, movement_reason, created_by
      ) values (
        tx.organization_id, tx.id, line.id, line.item_id, tx.destination_location_id,
        line.quantity, line.unit_price, 'purchase_received', (select auth.uid())
      );
      movement_count := movement_count + 1;
    elsif tx.transaction_type = 'sale' then
      insert into public.stock_movements(
        organization_id, transaction_id, transaction_line_id, item_id, location_id,
        quantity_delta, unit_cost, movement_reason, created_by
      ) values (
        tx.organization_id, tx.id, line.id, line.item_id, tx.source_location_id,
        -line.quantity, null, 'sale_dispatched', (select auth.uid())
      );
      movement_count := movement_count + 1;
    else
      insert into public.stock_movements(
        organization_id, transaction_id, transaction_line_id, item_id, location_id,
        quantity_delta, unit_cost, movement_reason, created_by
      ) values
      (
        tx.organization_id, tx.id, line.id, line.item_id, tx.source_location_id,
        -line.quantity, null, 'transfer_out', (select auth.uid())
      ),
      (
        tx.organization_id, tx.id, line.id, line.item_id, tx.destination_location_id,
        line.quantity, null, 'transfer_in', (select auth.uid())
      );
      movement_count := movement_count + 2;
    end if;
  end loop;

  update public.business_transactions
  set status = 'posted', updated_at = now()
  where id = tx.id and organization_id = tx.organization_id;

  return jsonb_build_object(
    'transactionId', tx.id,
    'status', 'posted',
    'stockMovementsCreated', movement_count
  );
end;
$$;

revoke all on function public.post_business_transaction(uuid) from public, anon;
grant execute on function public.post_business_transaction(uuid) to authenticated;
