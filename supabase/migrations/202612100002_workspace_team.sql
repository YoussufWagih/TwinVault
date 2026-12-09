-- Invitations appear in the destination account after email verification.
-- No email provider or privileged API credential is required.
create table private.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (length(email) between 3 and 254 and position('@' in email) > 1),
  role text not null check (role in ('employee','manager')),
  invited_by uuid not null references auth.users(id),
  expires_at timestamptz not null default now() + interval '7 days',
  unique (organization_id, email)
);
alter table private.workspace_invitations enable row level security;
revoke all on private.workspace_invitations from public, anon, authenticated;
create index workspace_invitation_email_idx on private.workspace_invitations(email, expires_at);
create trigger team_membership_audit after insert or update on public.organization_memberships
for each row execute function private.audit_row_change();
create trigger invitation_audit after insert or update or delete on private.workspace_invitations
for each row execute function private.audit_row_change();

create function public.my_workspace_invitations()
returns table(id uuid, workspace_name text, role text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, o.name, i.role, i.expires_at
  from private.workspace_invitations i
  join public.organizations o on o.id = i.organization_id
  join auth.users u on u.id = auth.uid() and lower(u.email) = i.email
  where u.email_confirmed_at is not null and i.expires_at > now()
    and not exists (select 1 from public.organization_memberships m
      where m.organization_id = i.organization_id and m.user_id = u.id)
  order by i.expires_at;
$$;

create function public.accept_workspace_invitation(invitation_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  invitation private.workspace_invitations;
begin
  delete from private.workspace_invitations i using auth.users u
  where i.id = invitation_id and i.expires_at > now() and u.id = auth.uid()
    and lower(u.email) = i.email and u.email_confirmed_at is not null
  returning i.* into invitation;
  if not found then raise exception 'Invitation unavailable' using errcode = 'P0002'; end if;
  insert into public.organization_memberships (organization_id, user_id, role)
  values (invitation.organization_id, auth.uid(), invitation.role);
  return invitation.organization_id;
end;
$$;

create function public.workspace_team(workspace_id uuid)
returns table(id uuid, email text, role text, status text, expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_org_role(workspace_id, array['owner','admin']) then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  return query
    select m.id, u.email::text, m.role, m.status, null::timestamptz
    from public.organization_memberships m join auth.users u on u.id = m.user_id
    where m.organization_id = workspace_id
    union all
    select i.id, i.email, i.role, 'pending', i.expires_at
    from private.workspace_invitations i
    where i.organization_id = workspace_id and i.expires_at > now();
end;
$$;

create function public.manage_workspace_team(workspace_id uuid, operation text,
  target_id uuid default null, recipient text default null, desired_role text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(trim(recipient));
begin
  if not private.has_org_role(workspace_id, array['owner','admin']) then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  if operation = 'invite' then
    if exists (select 1 from public.organization_memberships m join auth.users u on u.id=m.user_id
      where m.organization_id=workspace_id and lower(u.email)=address) then
      raise exception 'Already a member' using errcode = '23505';
    end if;
    insert into private.workspace_invitations (organization_id, email, role, invited_by)
      values (workspace_id, address, desired_role, auth.uid())
      on conflict (organization_id, email) do update
        set role = excluded.role, expires_at = excluded.expires_at, invited_by = excluded.invited_by,
            id = excluded.id;
  elsif operation = 'revoke' then
    delete from private.workspace_invitations where id = target_id and organization_id = workspace_id;
  elsif operation in ('suspend','restore','role') then
    if operation = 'role' and (desired_role is null or desired_role not in ('employee','manager')) then
      raise exception 'Invalid role' using errcode = '22023';
    end if;
    update public.organization_memberships set
      status = case operation when 'suspend' then 'suspended' when 'restore' then 'active' else status end,
      role = case when operation = 'role' then desired_role else role end
    where id = target_id and organization_id = workspace_id and role in ('employee','manager')
      and user_id <> auth.uid();
  else
    raise exception 'Invalid operation' using errcode = '22023';
  end if;
  if not found then raise exception 'Team entry unavailable' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.my_workspace_invitations(), public.accept_workspace_invitation(uuid),
  public.workspace_team(uuid), public.manage_workspace_team(uuid,text,uuid,text,text) from public, anon;
grant execute on function public.my_workspace_invitations(), public.accept_workspace_invitation(uuid),
  public.workspace_team(uuid), public.manage_workspace_team(uuid,text,uuid,text,text) to authenticated;
