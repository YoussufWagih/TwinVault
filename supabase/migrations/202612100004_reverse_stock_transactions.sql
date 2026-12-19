-- Keep the original transaction, lines and ledger entries. Reversal appends
-- their exact opposite in the same database transaction and marks the original
-- void. Only posted business transactions (not production orders) qualify.
alter table public.stock_movements
  drop constraint stock_movements_movement_reason_check,
  add constraint stock_movements_movement_reason_check check (
    movement_reason in ('purchase_received', 'sale_dispatched', 'transfer_in', 'transfer_out',
      'production_consumed', 'production_output', 'adjustment', 'customer_return', 'supplier_return',
      'transaction_reversal')
  );

create index stock_movements_business_transaction_idx
  on public.stock_movements (organization_id, transaction_id)
  where transaction_id is not null;

create function public.reverse_business_transaction(input_organization_id uuid, target_transaction_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  tx public.business_transactions%rowtype;
  stock_check record;
  available_quantity numeric;
  movement_count integer;
begin
  if actor is null or not coalesce((select private.has_org_role(
    input_organization_id, array['owner','admin','manager']
  )), false) then
    raise exception 'Insufficient permissions to reverse transactions' using errcode = '42501';
  end if;

  -- Serialize with the original posting function and concurrent reversals.
  select * into tx from public.business_transactions
    where organization_id = input_organization_id and id = target_transaction_id for update;
  if not found then
    raise exception 'Transaction not found in this workspace' using errcode = 'P0002';
  end if;
  if tx.status = 'void' then
    if exists (select 1 from public.stock_movements
      where organization_id = tx.organization_id and transaction_id = tx.id
        and movement_reason = 'transaction_reversal') then
      return jsonb_build_object('transactionId', tx.id, 'status', 'void',
        'alreadyReversed', true, 'stockMovementsCreated', 0);
    end if;
    raise exception 'Only posted transactions can be reversed' using errcode = '22023';
  end if;
  if tx.status <> 'posted' or tx.transaction_type not in ('purchase','sale','transfer','adjustment') then
    raise exception 'Only posted purchases, sales, transfers and adjustments can be reversed' using errcode = '22023';
  end if;

  -- Match posting's stock lock keys. Check total per item/location, not each
  -- individual line, so duplicate lines cannot make balances negative.
  for stock_check in
    select item_id, location_id, sum(quantity_delta) as required_quantity
    from public.stock_movements
    where organization_id = tx.organization_id and transaction_id = tx.id
      and movement_reason <> 'transaction_reversal'
    group by item_id, location_id
    having sum(quantity_delta) > 0
    order by item_id, location_id
  loop
    perform pg_advisory_xact_lock(hashtextextended(
      tx.organization_id::text || ':' || stock_check.item_id::text || ':' || stock_check.location_id::text, 0
    ));
    select coalesce(sum(quantity_delta), 0) into available_quantity from public.stock_movements
    where organization_id = tx.organization_id
      and item_id = stock_check.item_id and location_id = stock_check.location_id;

    if available_quantity < stock_check.required_quantity then
      raise exception 'Not enough stock remains at the original receiving location to reverse this transaction'
        using errcode = '23514';
    end if;
  end loop;

  insert into public.stock_movements (
    organization_id, transaction_id, transaction_line_id, item_id, location_id,
    quantity_delta, unit_cost, movement_reason, created_by
  )
  select organization_id, transaction_id, transaction_line_id, item_id, location_id,
    -quantity_delta, unit_cost, 'transaction_reversal', actor
  from public.stock_movements
  where organization_id = tx.organization_id and transaction_id = tx.id
    and movement_reason <> 'transaction_reversal';
  get diagnostics movement_count = row_count;
  if movement_count = 0 then
    raise exception 'This transaction has no stock movements to reverse' using errcode = '22023';
  end if;

  update public.business_transactions set status = 'void'
    where organization_id = tx.organization_id and id = tx.id;
  insert into public.audit_events (organization_id, actor_user_id, action, entity_type, entity_id, changed_fields)
    values (tx.organization_id, actor, 'reverse', 'business_transaction', tx.id::text, array['status','stock_movements']);

  return jsonb_build_object('transactionId', tx.id, 'status', 'void',
    'alreadyReversed', false, 'stockMovementsCreated', movement_count);
end;
$$;

revoke all on function public.reverse_business_transaction(uuid,uuid) from public, anon;
grant execute on function public.reverse_business_transaction(uuid,uuid) to authenticated;
