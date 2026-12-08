-- Store all extracted invoice line items as structured, tenant-scoped invoice data.
alter table public.invoices
  add column if not exists line_items jsonb not null default '[]'::jsonb;

alter table public.invoices
  add constraint invoices_line_items_is_array
  check (jsonb_typeof(line_items) = 'array');
