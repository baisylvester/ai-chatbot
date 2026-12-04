-- Keep historical tenant/audit ownership by Auth ID when a deleted email account is recreated.
-- Trusted server writes still mirror users by ID. No role, membership or private assistant is moved.
create or replace function public.retire_deleted_auth_email()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  -- The core schema also supports test databases and other authentication providers.
  if pg_catalog.to_regclass('auth.users') is null then
    return new;
  end if;
  if not exists (
    select 1 from auth.users current_identity
    where current_identity.id = new.id
      and pg_catalog.lower(current_identity.email) = pg_catalog.lower(new.email)
      and current_identity.email_confirmed_at is not null
  ) then
    return new;
  end if;
  update public.users orphan
  set email = 'deleted-' || orphan.id::text || '@account.invalid'
  where orphan.id <> new.id
    and pg_catalog.lower(orphan.email) = pg_catalog.lower(new.email)
    and not exists (select 1 from auth.users old_identity where old_identity.id = orphan.id);
  return new;
end;
$function$;
revoke all on function public.retire_deleted_auth_email() from public;
create or replace trigger users_retire_deleted_auth_email
before insert or update of id, email on public.users
for each row execute function public.retire_deleted_auth_email();