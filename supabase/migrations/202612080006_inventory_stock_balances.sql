-- Aggregate stock in PostgreSQL so API results are never silently truncated
-- by a client-side movement-row limit. RLS is evaluated as the querying user.
create or replace view public.inventory_stock_balances
with (security_invoker = true)
as
select
  organization_id,
  item_id,
  location_id,
  sum(quantity_delta)::numeric(18,4) as quantity_on_hand
from public.stock_movements
group by organization_id, item_id, location_id
having sum(quantity_delta) <> 0;

revoke all on public.inventory_stock_balances from anon, public;
grant select on public.inventory_stock_balances to authenticated;
