-- =========================================================
-- Step 3 (2026-12-13): the Google Drive backup link.
-- Run once in Supabase → SQL Editor → New query → paste all → Run. Safe to run again.
--
-- One row: the company's Drive link. The refresh token in it is ENCRYPTED by the website's
-- server (worker/index.js) with a key only the server has, so even a signed-in user who
-- reads it sees scrambled text. Nobody can touch the table directly — only the functions
-- below, and only people on the allow-list (public.is_allowed()).
-- =========================================================

create table if not exists public.drive_link (
  id             integer primary key default 1 check (id = 1),
  refresh_token  text not null,
  folder_id      text not null,
  google_email   text,
  connected_by   text,
  connected_at   timestamptz not null default now(),
  last_backup_at timestamptz,
  last_file      text,
  last_error     text
);
alter table public.drive_link enable row level security;
revoke all on public.drive_link from anon, authenticated;
-- deliberately NO policies: only the security-definer functions below read or write it

-- what every device may see: connected or not, and when the last copy went in (no token)
create or replace function public.drive_status() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_allowed() then raise exception 'not allowed'; end if;
  return (select json_build_object(
            'connected', true, 'google_email', d.google_email, 'connected_by', d.connected_by,
            'connected_at', d.connected_at, 'last_backup_at', d.last_backup_at,
            'last_file', d.last_file, 'last_error', d.last_error)
          from public.drive_link d where d.id = 1);
end $$;

-- for the server only in practice: the sealed token and the folder
create or replace function public.drive_secret() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_allowed() then raise exception 'not allowed'; end if;
  return (select json_build_object('refresh_token', d.refresh_token, 'folder_id', d.folder_id, 'last_file', d.last_file)
          from public.drive_link d where d.id = 1);
end $$;

create or replace function public.drive_save(p_refresh text, p_folder text, p_google_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_allowed() then raise exception 'not allowed'; end if;
  insert into public.drive_link (id, refresh_token, folder_id, google_email, connected_by, connected_at, last_backup_at, last_file, last_error)
  values (1, p_refresh, p_folder, p_google_email, lower(coalesce(auth.jwt() ->> 'email', '')), now(), null, null, null)
  on conflict (id) do update set
    refresh_token = excluded.refresh_token, folder_id = excluded.folder_id, google_email = excluded.google_email,
    connected_by = excluded.connected_by, connected_at = now(), last_backup_at = null, last_file = null, last_error = null;
end $$;

create or replace function public.drive_save_folder(p_folder text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_allowed() then raise exception 'not allowed'; end if;
  update public.drive_link set folder_id = p_folder where id = 1;
end $$;

create or replace function public.drive_mark(p_file text, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_allowed() then raise exception 'not allowed'; end if;
  update public.drive_link
     set last_backup_at = case when p_file is not null then now() else last_backup_at end,
         last_file      = coalesce(p_file, last_file),
         last_error     = p_error
   where id = 1;
end $$;

create or replace function public.drive_unlink() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_allowed() then raise exception 'not allowed'; end if;
  delete from public.drive_link where id = 1;
end $$;

revoke all on function public.drive_status(), public.drive_secret(), public.drive_save(text, text, text),
  public.drive_save_folder(text), public.drive_mark(text, text), public.drive_unlink() from public, anon;
grant execute on function public.drive_status(), public.drive_secret(), public.drive_save(text, text, text),
  public.drive_save_folder(text), public.drive_mark(text, text), public.drive_unlink() to authenticated;
