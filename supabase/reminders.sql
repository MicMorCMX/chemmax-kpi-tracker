-- =====================================================================
-- ChemMax KPI Tracker — end-of-shift reminders (add-on)
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Only ADDS things. Existing pharmacies, staff, PINs, KPIs and shifts are untouched.
-- Safe to re-run.
-- =====================================================================

-- Store default: reminder time and the days the store trades (1 = Mon ... 7 = Sun).
alter table public.pharmacies add column if not exists reminder_time time;
alter table public.pharmacies add column if not exists reminder_days smallint[] not null default '{1,2,3,4,5,6,7}';

-- Optional personal override for staff on varied shifts (null = use the store's setting).
alter table public.staff add column if not exists reminder_time time;
alter table public.staff add column if not exists reminder_days smallint[];
alter table public.staff add column if not exists reminders_off boolean not null default false;

-- Phones that agreed to receive reminders. One row per phone/browser.
create table if not exists public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  staff_id     uuid not null references public.staff(id) on delete cascade,
  endpoint     text not null unique,
  p256dh       text not null,
  auth         text not null,
  user_agent   text,
  created_at   timestamptz not null default now(),
  last_sent_on date
);
create index if not exists push_subscriptions_staff_idx on public.push_subscriptions(staff_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;   -- reached only through the functions below

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public._check_days(p_days smallint[])
returns smallint[] language plpgsql immutable as $$
declare clean smallint[];
begin
  if p_days is null then return null; end if;
  select coalesce(array_agg(distinct d order by d), '{}') into clean from unnest(p_days) d;
  if exists (select 1 from unnest(clean) d where d < 1 or d > 7) then
    raise exception 'Days must be 1 (Mon) to 7 (Sun).';
  end if;
  return clean;
end $$;

-- ---------------------------------------------------------------------
-- Staff phone functions (no account; use the phone's sign-in token)
-- ---------------------------------------------------------------------

-- Same as before, plus the reminder settings this person sees.
create or replace function public.staff_context(p_token text)
returns json language plpgsql volatile security definer set search_path = public as $$
declare
  s  public.staff;
  ph public.pharmacies;
  d  date;
begin
  s := public._staff_from_token(p_token);
  select * into ph from public.pharmacies where id = s.pharmacy_id;
  d := (now() at time zone ph.timezone)::date;
  return json_build_object(
    'staff',    json_build_object('id', s.id, 'name', s.name),
    'pharmacy', json_build_object('id', ph.id, 'name', ph.name),
    'today',    d,
    'kpis', coalesce((select json_agg(json_build_object('id', k.id, 'name', k.name, 'daily_target', k.daily_target)
                                      order by k.sort_order, k.created_at)
                        from public.kpis k where k.pharmacy_id = ph.id and k.active), '[]'::json),
    'entries', coalesce((select json_agg(json_build_object('shift_date', e.shift_date, 'counts', e.counts,
                                                           'notes', e.notes, 'updated_at', e.updated_at)
                                         order by e.shift_date desc)
                           from public.shift_entries e where e.staff_id = s.id and e.shift_date >= d - 13), '[]'::json),
    'reminder', json_build_object(
        'store_time', to_char(ph.reminder_time, 'HH24:MI'),
        'store_days', ph.reminder_days,
        'my_time',    to_char(s.reminder_time, 'HH24:MI'),
        'my_days',    s.reminder_days,
        'off',        s.reminders_off));
end $$;

create or replace function public.staff_push_subscribe(p_token text, p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql volatile security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff_from_token(p_token);
  if p_endpoint is null or p_endpoint !~ '^https://' or char_length(p_endpoint) > 2000
     or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'Invalid notification subscription.';
  end if;
  insert into public.push_subscriptions(staff_id, endpoint, p256dh, auth, user_agent)
  values (s.id, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
     set staff_id = excluded.staff_id, p256dh = excluded.p256dh, auth = excluded.auth,
         user_agent = excluded.user_agent, last_sent_on = null;
  update public.staff set reminders_off = false where id = s.id;
end $$;

create or replace function public.staff_push_unsubscribe(p_token text, p_endpoint text)
returns void language plpgsql volatile security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff_from_token(p_token);
  delete from public.push_subscriptions where endpoint = p_endpoint and staff_id = s.id;
end $$;

-- Personal reminder settings. p_time / p_days null = use the store's setting.
create or replace function public.staff_set_reminder(p_token text, p_time time, p_days smallint[], p_off boolean)
returns void language plpgsql volatile security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff_from_token(p_token);
  update public.staff
     set reminder_time = p_time,
         reminder_days = public._check_days(p_days),
         reminders_off = coalesce(p_off, false)
   where id = s.id;
end $$;

-- ---------------------------------------------------------------------
-- Manager functions
-- ---------------------------------------------------------------------

-- Store default reminder. p_time null = reminders off for this store (personal times still work).
create or replace function public.set_store_reminder(p_id uuid, p_time time, p_days smallint[])
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.can_manage(p_id) then raise exception 'You don''t manage this pharmacy.'; end if;
  update public.pharmacies
     set reminder_time = p_time,
         reminder_days = coalesce(public._check_days(p_days), '{1,2,3,4,5,6,7}')
   where id = p_id;
end $$;

create or replace function public.reminder_stats(p_pharmacy uuid)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_manage(p_pharmacy) then raise exception 'You don''t manage this pharmacy.'; end if;
  return json_build_object(
    'active_staff', (select count(*) from public.staff where pharmacy_id = p_pharmacy and active),
    'with_reminders', (select count(distinct ps.staff_id) from public.push_subscriptions ps
                         join public.staff s on s.id = ps.staff_id
                        where s.pharmacy_id = p_pharmacy and s.active and not s.reminders_off));
end $$;

-- ---------------------------------------------------------------------
-- Used only by the sending function (runs every 5 minutes)
-- ---------------------------------------------------------------------

-- Picks every phone that is due a reminder right now, marks it as sent for today, and returns it.
-- Due = within 60 minutes after the reminder time, on a reminder day, in the pharmacy's time zone,
-- and that staff member has NOT logged a shift for today yet.
create or replace function public.claim_due_reminders()
returns table(sub_id uuid, endpoint text, p256dh text, auth text, staff_name text, pharmacy_name text)
language plpgsql volatile security definer set search_path = public as $$
begin
  return query
  with cand as (
    select ps.id, ps.staff_id,
           (now() at time zone ph.timezone) as lnow,
           coalesce(st.reminder_time, ph.reminder_time) as rtime,
           coalesce(st.reminder_days, ph.reminder_days) as rdays,
           ps.last_sent_on
      from public.push_subscriptions ps
      join public.staff st on st.id = ps.staff_id and st.active and not st.reminders_off
      join public.pharmacies ph on ph.id = st.pharmacy_id and ph.active
  ), due as (
    select c.id, c.lnow from cand c
     where c.rtime is not null
       and extract(isodow from c.lnow)::smallint = any(c.rdays)
       and ((extract(epoch from (c.lnow::time - c.rtime)) / 60)::int + 1440) % 1440 < 60
       and c.last_sent_on is distinct from c.lnow::date
       and not exists (select 1 from public.shift_entries e
                        where e.staff_id = c.staff_id and e.shift_date = c.lnow::date)
  )
  update public.push_subscriptions p
     set last_sent_on = due.lnow::date
    from due
   where p.id = due.id
  returning p.id, p.endpoint, p.p256dh, p.auth,
            (select name from public.staff where id = p.staff_id),
            (select ph.name from public.staff s2 join public.pharmacies ph on ph.id = s2.pharmacy_id where s2.id = p.staff_id);
end $$;

-- Removes phones that have uninstalled the app or turned notifications off.
create or replace function public.remove_push_subscriptions(p_ids uuid[])
returns void language sql volatile security definer set search_path = public as $$
  delete from public.push_subscriptions where id = any(p_ids);
$$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke execute on function public._check_days(smallint[]) from public, anon, authenticated;
revoke execute on function public.staff_push_subscribe(text, text, text, text, text) from public;
revoke execute on function public.staff_push_unsubscribe(text, text) from public;
revoke execute on function public.staff_set_reminder(text, time, smallint[], boolean) from public;
revoke execute on function public.set_store_reminder(uuid, time, smallint[]) from public, anon;
revoke execute on function public.reminder_stats(uuid) from public, anon;
revoke execute on function public.claim_due_reminders() from public, anon, authenticated;
revoke execute on function public.remove_push_subscriptions(uuid[]) from public, anon, authenticated;

grant execute on function public.staff_context(text) to anon, authenticated;
grant execute on function public.staff_push_subscribe(text, text, text, text, text) to anon, authenticated;
grant execute on function public.staff_push_unsubscribe(text, text) to anon, authenticated;
grant execute on function public.staff_set_reminder(text, time, smallint[], boolean) to anon, authenticated;
grant execute on function public.set_store_reminder(uuid, time, smallint[]) to authenticated;
grant execute on function public.reminder_stats(uuid) to authenticated;
