-- Private invoice file storage. Files are private and scoped to an organization.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'private-invoices',
  'private-invoices',
  false,
  26214400,
  array['application/pdf', 'image/jpeg', 'image/png']
)
on conflict (id) do update
set public = false,
    file_size_limit = 26214400,
    allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png'];

create policy "private invoice files: organization members can read"
on storage.objects for select to authenticated
using (
  bucket_id = 'private-invoices'
  and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (select private.is_org_member(((storage.foldername(name))[1])::uuid))
    else false
  end
);

create policy "private invoice files: members upload to own user folder"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'private-invoices'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (select private.is_org_member(((storage.foldername(name))[1])::uuid))
    else false
  end
);

create policy "private invoice files: managers delete"
on storage.objects for delete to authenticated
using (
  bucket_id = 'private-invoices'
  and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (select private.has_org_role(((storage.foldername(name))[1])::uuid, array['owner','admin','manager']))
    else false
  end
);

-- Permit a member to clean up their own upload if metadata registration fails.
create policy "private invoice files: uploader can delete own files"
on storage.objects for delete to authenticated
using (
  bucket_id = 'private-invoices'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and case
    when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then (select private.is_org_member(((storage.foldername(name))[1])::uuid))
    else false
  end
);
