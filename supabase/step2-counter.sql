
-- =====================================================================================
-- SSV Quotations — one shared number counter for every device (2026-11-21)
--
-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Safe to run again. Run schema.sql first (this uses its is_allowed() check).
--
-- Why: each device used to keep its own counter, so the website, the Windows app and a
-- second browser could each issue SER/023/26-27. Now a NEW document asks this counter for
-- its number. Two devices asking at the same moment always get different numbers.
--
-- The app sends the highest number it already knows of (p_floor), so the counter always
-- starts above every number already issued — the archive, and anything a PC issued while
-- offline. Nothing needs to be seeded by hand.
-- =====================================================================================

create table if not exists public.doc_counters (
  series     text primary key,          -- e.g. 'SER|26-27', 'QTN|26-27', 'QTN-M|26-27'
  last_seq   integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.doc_counters enable row level security;
revoke all on public.doc_counters from anon, authenticated;
grant select on public.doc_counters to authenticated;

drop policy if exists "allowed users read counters" on public.doc_counters;
create policy "allowed users read counters" on public.doc_counters
  for select to authenticated using (public.is_allowed());
-- no insert/update/delete policy: only take_number() below changes a counter

create or replace function public.take_number(p_series text, p_floor integer default 0)
returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not public.is_allowed() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_series is null or length(p_series) > 40 then
    raise exception 'bad series';
  end if;
  insert into public.doc_counters (series, last_seq, updated_by)
  values (upper(p_series), greatest(coalesce(p_floor, 0), 0) + 1, lower(coalesce(auth.jwt() ->> 'email', '')))
  on conflict (series) do update
    set last_seq   = greatest(public.doc_counters.last_seq, coalesce(p_floor, 0)) + 1,
        updated_at = now(),
        updated_by = excluded.updated_by
  returning last_seq into n;
  return n;
end;
$$;
revoke all on function public.take_number(text, integer) from public, anon;
grant execute on function public.take_number(text, integer) to authenticated;
