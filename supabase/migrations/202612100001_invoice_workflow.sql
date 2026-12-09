-- Existing invoices have no reliable currency. Do not relabel them as USD.
alter table public.invoices add column currency_code text
  check (currency_code ~ '^[A-Z]{3}$');

create index invoices_workspace_page_idx on public.invoices
  (organization_id, invoice_date desc nulls last, created_at desc, id desc);
create index documents_invoice_idx on public.documents (organization_id, invoice_id);

-- Members can attach an unassigned upload to an invoice they create. The existing
-- composite foreign key enforces that the document and invoice share a workspace.
grant update (invoice_id) on public.documents to authenticated;
create policy documents_attach_once on public.documents for update to authenticated
using (invoice_id is null and private.is_org_member(organization_id))
with check (
  private.is_org_member(organization_id) and exists (
    select 1 from public.invoices i where i.id = documents.invoice_id
      and i.organization_id = documents.organization_id and i.created_by = auth.uid()
  )
);

-- One transaction for both writes. Concurrent attempts cannot create orphan invoices.
create function public.create_invoice_with_document(invoice_data jsonb, source_document_id uuid)
returns public.invoices language plpgsql security invoker set search_path = '' as $$
declare
  input public.invoices;
  saved public.invoices;
begin
  input := jsonb_populate_record(null::public.invoices, invoice_data);
  insert into public.invoices (
    organization_id, invoice_number, invoice_date, buyer_name, supplier_name,
    factory_name, factory_region, material, sku, unit_cost, net_spend, currency_code,
    margin_percent, capacity, certifications, internships, industry, private_tags,
    ocr_notes, line_items
  ) values (
    input.organization_id, input.invoice_number, input.invoice_date, input.buyer_name, input.supplier_name,
    input.factory_name, input.factory_region, input.material, input.sku, input.unit_cost, input.net_spend,
    input.currency_code, input.margin_percent, input.capacity, coalesce(input.certifications, '{}'),
    coalesce(input.internships, '{}'), input.industry, coalesce(input.private_tags, '{}'),
    input.ocr_notes, coalesce(input.line_items, '[]')
  ) returning * into saved;

  update public.documents set invoice_id = saved.id
    where organization_id = saved.organization_id and id = source_document_id and invoice_id is null;
  if not found then
    raise exception 'Document unavailable or already linked' using errcode = 'P0002';
  end if;
  return saved;
end;
$$;
revoke all on function public.create_invoice_with_document(jsonb,uuid) from public, anon;
grant execute on function public.create_invoice_with_document(jsonb,uuid) to authenticated;
