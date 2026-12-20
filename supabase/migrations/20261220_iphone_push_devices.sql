-- =====================================================================
--  iPhone app — phones that receive push notifications
--  Review, then run once in Supabase → SQL Editor (safe to re-run).
--  The same section is at the end of schema.sql, so a full schema run also adds it.
-- =====================================================================

-- one row per phone; a phone belongs to whoever signed in on it last
create table if not exists public.push_devices (
  token      text primary key,                       -- Apple's device token for this app on this phone
  user_id    uuid not null references public.profiles(id) on delete cascade,
  platform   text not null default 'ios' check (platform in ('ios')),
  apns_env   text check (apns_env in ('production', 'sandbox')),   -- learnt by the push-send function
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_push_devices_user on public.push_devices(user_id);

alter table public.push_devices enable row level security;
drop policy if exists p_push_read on public.push_devices;
create policy p_push_read on public.push_devices for select to authenticated using (user_id = auth.uid());
-- no insert/update/delete policies: the app writes only through the two functions below,
-- and the push-send Netlify function reads with the service-role key
revoke all on public.push_devices from anon;

-- the signed-in person registers this phone (taking it over from anyone who used it before)
create or replace function public.register_push_device(p_token text, p_platform text default 'ios') returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_token is null or p_token !~ '^[0-9A-Fa-f]{32,200}$' then raise exception 'Bad device token'; end if;
  insert into public.push_devices (token, user_id, platform)
  values (lower(p_token), auth.uid(), coalesce(p_platform, 'ios'))
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end $$;

-- on sign-out: stop sending this person's notifications to this phone
create or replace function public.unregister_push_device(p_token text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_devices where token = lower(p_token) and user_id = auth.uid();
$$;

revoke execute on function public.register_push_device(text, text), public.unregister_push_device(text) from public, anon;
grant execute on function public.register_push_device(text, text), public.unregister_push_device(text) to authenticated;

notify pgrst, 'reload schema';
