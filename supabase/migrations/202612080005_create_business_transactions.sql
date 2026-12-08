-- Create draft transactions and their lines atomically through the authenticated API.

create or replace function public.create_business_transaction(
  input_organization_id uuid,
  input_transaction_type text,
  input_transaction_date date,
  input_partner_id uuid,
  input_source_location_id uuid,
  input_destination_location_id uuid,
  input_currency_code text,
  input_reference_number text,
  input_notes text,
  input_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_transaction_id uuid;
  line jsonb;
  parsed_item_id uuid;
  parsed_quantity numeric(18,4);
  parsed_unit_price numeric(18,4);
  parsed_line_total numeric(18,2);
begin
  if (select auth.uid()) is null
    or not (select private.is_org_member(input_organization_id)) then
    raise exception 'Organization membership required' using errcode = '42501';
  end if;

  if input_transaction_type not in ('purchase','sale','transfer','adjustment','production') then
    raise exception 'Invalid transaction type' using errcode = '22023';
  end if;

  if input_lines is null or jsonb_typeof(input_lines) is distinct from 'array' then
    raise exception 'Transaction lines must be provided as an array' using errcode = '22023';
  end if;
  if jsonb_array_length(input_lines) < 1 or jsonb_array_length(input_lines) > 200 then
    raise exception 'A transaction must contain between 1 and 200 lines' using errcode = '22023';
  end if;

  if input_currency_code is null or input_currency_code !~ '^[A-Z]{3}$' then
    raise exception 'Currency must be a three-letter uppercase code' using errcode = '22023';
  end if;

  insert into public.business_transactions(
    organization_id, transaction_type, status, transaction_date, partner_id,
    source_location_id, destination_location_id, currency_code, reference_number,
    notes, created_by
  ) values (
    input_organization_id, input_transaction_type, 'draft',
    coalesce(input_transaction_date, current_date), input_partner_id,
    input_source_location_id, input_destination_location_id,
    input_currency_code, nullif(trim(input_reference_number), ''),
    nullif(trim(input_notes), ''), (select auth.uid())
  )
  returning id into new_transaction_id;

  for line in select value from jsonb_array_elements(input_lines)
  loop
    begin
      parsed_item_id := (line ->> 'itemId')::uuid;
      parsed_quantity := (line ->> 'quantity')::numeric;
      parsed_unit_price := nullif(line ->> 'unitPrice', '')::numeric;
      parsed_line_total := nullif(line ->> 'lineTotal', '')::numeric;
    exception when others then
      raise exception 'A transaction line contains invalid item or numeric values' using errcode = '22023';
    end;

    if parsed_quantity is null or parsed_quantity <= 0
      or (parsed_unit_price is not null and parsed_unit_price < 0)
      or (parsed_line_total is not null and parsed_line_total < 0) then
      raise exception 'Transaction line quantities must be positive and prices cannot be negative' using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.inventory_items
      where id = parsed_item_id and organization_id = input_organization_id and is_active
    ) then
      raise exception 'A transaction line references an inactive or unavailable item' using errcode = '22023';
    end if;

    insert into public.business_transaction_lines(
      organization_id, transaction_id, item_id, quantity, unit_price, line_total, notes
    ) values (
      input_organization_id, new_transaction_id, parsed_item_id,
      parsed_quantity, parsed_unit_price, parsed_line_total,
      nullif(trim(line ->> 'notes'), '')
    );
  end loop;

  return new_transaction_id;
end;
$$;

revoke all on function public.create_business_transaction(uuid,text,date,uuid,uuid,uuid,text,text,text,jsonb)
  from public, anon;
grant execute on function public.create_business_transaction(uuid,text,date,uuid,uuid,uuid,text,text,text,jsonb)
  to authenticated;
 then
    raise exception 'Currency must be a three-letter uppercase code' using errcode = '22023';
  end if;

  insert into public.business_transactions(
    organization_id, transaction_type, status, transaction_date, partner_id,
    source_location_id, destination_location_id, currency_code, reference_number,
    notes, created_by
  ) values (
    input_organization_id, input_transaction_type, 'draft',
    coalesce(input_transaction_date, current_date), input_partner_id,
    input_source_location_id, input_destination_location_id,
    input_currency_code, nullif(trim(input_reference_number), ''),
    nullif(trim(input_notes), ''), (select auth.uid())
  )
  returning id into new_transaction_id;

  for line in select value from jsonb_array_elements(input_lines)
  loop
    begin
      parsed_item_id := (line ->> 'itemId')::uuid;
      parsed_quantity := (line ->> 'quantity')::numeric;
      parsed_unit_price := nullif(line ->> 'unitPrice', '')::numeric;
      parsed_line_total := nullif(line ->> 'lineTotal', '')::numeric;
    exception when others then
      raise exception 'A transaction line contains invalid item or numeric values' using errcode = '22023';
    end;

    if parsed_quantity is null or parsed_quantity <= 0
      or (parsed_unit_price is not null and parsed_unit_price < 0)
      or (parsed_line_total is not null and parsed_line_total < 0) then
      raise exception 'Transaction line quantities must be positive and prices cannot be negative' using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.inventory_items
      where id = parsed_item_id and organization_id = input_organization_id and is_active
    ) then
      raise exception 'A transaction line references an inactive or unavailable item' using errcode = '22023';
    end if;

    insert into public.business_transaction_lines(
      organization_id, transaction_id, item_id, quantity, unit_price, line_total, notes
    ) values (
      input_organization_id, new_transaction_id, parsed_item_id,
      parsed_quantity, parsed_unit_price, parsed_line_total,
      nullif(trim(line ->> 'notes'), '')
    );
  end loop;

  return new_transaction_id;
end;
$$;

revoke all on function public.create_business_transaction(uuid,text,date,uuid,uuid,uuid,text,text,text,jsonb)
  from public, anon;
grant execute on function public.create_business_transaction(uuid,text,date,uuid,uuid,uuid,text,text,text,jsonb)
  to authenticated;
 then
    raise exception 'Currency must be a three-letter uppercase code' using errcode = '22023';
  end if;

  insert into public.business_transactions(
    organization_id, transaction_type, status, transaction_date, partner_id,
    source_location_id, destination_location_id, currency_code, reference_number,
    notes, created_by
  ) values (
    input_organization_id, input_transaction_type, 'draft',
    coalesce(input_transaction_date, current_date), input_partner_id,
    input_source_location_id, input_destination_location_id,
    input_currency_code, nullif(trim(input_reference_number), ''),
    nullif(trim(input_notes), ''), (select auth.uid())
  )
  returning id into new_transaction_id;

  for line in select value from jsonb_array_elements(input_lines)
  loop
    begin
      parsed_item_id := (line ->> 'itemId')::uuid;
      parsed_quantity := (line ->> 'quantity')::numeric;
      parsed_unit_price := nullif(line ->> 'unitPrice', '')::numeric;
      parsed_line_total := nullif(line ->> 'lineTotal', '')::numeric;
    exception when others then
      raise exception 'A transaction line contains invalid item or numeric values' using errcode = '22023';
    end;

    if parsed_quantity is null or parsed_quantity <= 0
      or (parsed_unit_price is not null and parsed_unit_price < 0)
      or (parsed_line_total is not null and parsed_line_total < 0) then
      raise exception 'Transaction line quantities must be positive and prices cannot be negative' using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.inventory_items
      where id = parsed_item_id and organization_id = input_organization_id and is_active
    ) then
      raise exception 'A transaction line references an inactive or unavailable item' using errcode = '22023';
    end if;

    insert into public.business_transaction_lines(
      organization_id, transaction_id, item_id, quantity, unit_price, line_total, notes
    ) values (
      input_organization_id, new_transaction_id, parsed_item_id,
      parsed_quantity, parsed_unit_price, parsed_line_total,
      nullif(trim(line ->> 'notes'), '')
    );
  end loop;

  return new_transaction_id;
end;
$$;

revoke all on function public.create_business_transaction(uuid,text,date,uuid,uuid,uuid,text,text,text,jsonb)
  from public, anon;
grant execute on function public.create_business_transaction(uuid,text,date,uuid,uuid,uuid,text,text,text,jsonb)
  to authenticated;
 then
    raise exception 'Currency must be a three-letter uppercase code' using errcode = '22023';
  end if;

  insert into public.business_transactions(
    organization_id, transaction_type, status, transaction_date, partner_id,
    source_location_id, destination_location_id, currency_code, reference_number,
    notes, created_by
  ) values (
    input_organization_id, input_transaction_type, 'draft',
    coalesce(input_transaction_date, current_date), input_partner_id,
    input_source_location_id, input_destination_location_id,
    input_currency_code, nullif(trim(input_reference_number), ''),
    nullif(trim(input_notes), ''), (select auth.uid())
  )
  returning id into new_transaction_id;

  for line in select value from jsonb_array_elements(input_lines)
  loop
    begin
      parsed_item_id := (line ->> 'itemId')::uuid;
      parsed_quantity := (line ->> 'quantity')::numeric;
      parsed_unit_price := nullif(line ->> 'unitPrice', '')::numeric;
      parsed_line_total := nullif(line ->> 'lineTotal', '')::numeric;
    exception when others then
      raise exception 'A transaction line contains invalid item or numeric values' using errcode = '22023';
    end;

    if parsed_quantity is null or parsed_quantity <= 0
      or (parsed_unit_price is not null and parsed_unit_price < 0)
      or (parsed_line_total is not null and parsed_line_total < 0) then
      raise exception 'Transaction line quantities must be positive and prices cannot be negative' using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.inventory_items
      where id = parsed_item_id and organization_id = input_organization_id and is_active
    ) then
      raise exception 'A transaction line references an inactive or unavailable item' using errcode = '22023';
    end if;

    insert into public.business_transaction_lines(
      organization_id, transaction_id, item_id, quantity, unit_price, line_total, notes
    ) values (
      input_organization_id, new_transaction_id, parsed_item_id,
      parsed_quantity, parsed_unit_price, parsed_line_total,
      nullif(trim(line ->> 'notes'), '')
    );
  end loop;

  return new_transaction_id;
end;
$$;

revoke all on function public.create_business_transaction(uuid,text,date,uuid,uuid,uuid,text,text,text,jsonb)
  from public, anon;
grant execute on function public.create_business_transaction(uuid,text,date,uuid,uuid,uuid,text,text,text,jsonb)
  to authenticated;
