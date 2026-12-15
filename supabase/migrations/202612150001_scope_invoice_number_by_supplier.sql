-- Keep the printed invoice number unchanged. Scope duplicate checks to the
-- workspace and normalized supplier name until a stable issuer ID exists.
-- A missing supplier retains the existing one-per-number rule for unknown issuers.
begin;
create unique index invoices_org_supplier_invoice_number_uidx
  on public.invoices (
    organization_id,
    (lower(btrim(regexp_replace(coalesce(supplier_name, ''), '[[:space:]]+', ' ', 'g')))),
    invoice_number
  );
alter table public.invoices drop constraint invoices_organization_id_invoice_number_key;
commit;
