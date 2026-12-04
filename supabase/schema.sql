-- =====================================================================================
-- SSV Quotations — cloud backup, Step 1 of the online version (2026-11-13)
--
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- It is safe to run again; it only creates what is missing.
--
-- What it sets up
--   allowed_users   the 3 email addresses that may sign in and see backups. The app cannot
--                   read or change this table at all; only you can, from the dashboard.
--   backups         one row per backup. `data` holds exactly what "Download backup (.json)"
--                   writes, so any row can be restored into the app or saved as a file.
--                   Allowed users can ADD and READ rows. Nobody can change or delete a row
--                   from the app — a mistake, or a stolen login, cannot wipe the history.
--   prune_backups   keeps every backup from the last 7 days, then the newest one per day
--                   for 180 days, then the newest one per month for good. Runs nightly.
-- =====================================================================================

-- ---------- 1. who may sign in ----------
create table if not exists public.allowed_users (
  email text primary key check (email = lower(email))
);
alter table public.allowed_users enable row level security;
-- no policies on purpose: the app can neither list nor edit this table
revoke all on public.allowed_users from anon, authenticated;

-- Allowed SSV Engineering Works email addresses (lower case).
-- Re-running this safely keeps the 3 company emails allowed and removes old placeholders.
insert into public.allowed_users (email) values
  ('gandhampraveen004@gmail.com'),
  ('gandhamsatheesh111@gmail.com'),
  ('navyasrianumula999@gmail.com')
on conflict do nothing;
delete from public.allowed_users
where email in (
  'first.person@example.com',
  'second.person@example.com',
  'third.person@example.com'
);

-- true only for a signed-in user whose email is on the list
create or replace function public.is_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.allowed_users a
    where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_allowed() from public, anon;
grant execute on function public.is_allowed() to authenticated;

-- reject Sign Up attempts in auth.users unless the email is already in public.allowed_users.
-- This lets allowed company emails self-register safely on the website Create Account tab
-- while keeping random strangers completely blocked at the database level.
create or replace function public.enforce_allowed_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.allowed_users a
    where a.email = lower(coalesce(new.email, ''))
  ) then
    raise exception 'Signups are restricted to allowed company emails' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_allowed_signup() from public, anon, authenticated;

drop trigger if exists check_allowed_signup on auth.users;
create trigger check_allowed_signup
  before insert on auth.users
  for each row execute function public.enforce_allowed_signup();

-- ---------- 2. the backups ----------
create table if not exists public.backups (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),
  user_email   text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  device_id    text,
  device_label text,
  doc_count    integer,
  bytes        integer,
  sha256       text,
  data         jsonb not null
);
create index if not exists backups_created_at_idx on public.backups (created_at desc);
alter table public.backups enable row level security;

revoke all on public.backups from anon, authenticated;
grant select, insert on public.backups to authenticated;

drop policy if exists "allowed users add backups" on public.backups;
create policy "allowed users add backups" on public.backups
  for insert to authenticated
  with check (public.is_allowed() and user_email = lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists "allowed users read backups" on public.backups;
create policy "allowed users read backups" on public.backups
  for select to authenticated
  using (public.is_allowed());
-- deliberately NO update and NO delete policy

-- ---------- 3. keeping the history a sensible size ----------
create or replace function public.prune_backups() returns integer
language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  delete from public.backups b
  where b.created_at < now() - interval '7 days'
    and b.id not in (
      select distinct on (bucket) id from (
        select id, created_at,
               date_trunc(case when created_at > now() - interval '180 days' then 'day' else 'month' end,
                          created_at) as bucket
        from public.backups
      ) k
      order by bucket, created_at desc
    );
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.prune_backups() from public, anon, authenticated;

-- nightly at 03:00 India time (21:30 UTC)
create extension if not exists pg_cron with schema pg_catalog;   -- Supabase installs pg_cron here
grant usage on schema cron to postgres;
select cron.unschedule(jobid) from cron.job where jobname = 'prune-ssv-backups';
select cron.schedule('prune-ssv-backups', '30 21 * * *', 'select public.prune_backups()');
