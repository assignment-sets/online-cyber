-- Staff Web Push subscriptions and atomic burst-coalescing state
-- All database access happens exclusively from Next.js server routes via SUPABASE_SECRET_KEY (service_role).

create table public.staff_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff_users(id) on delete cascade,
  endpoint text not null check (char_length(endpoint) between 16 and 2048),
  p256dh text not null check (char_length(p256dh) between 16 and 512),
  auth text not null check (char_length(auth) between 8 and 256),
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (staff_id, endpoint)
);

create index staff_push_subscriptions_staff_id_idx
  on public.staff_push_subscriptions (staff_id);

create trigger staff_push_subscriptions_set_updated_at
  before update on public.staff_push_subscriptions
  for each row
  execute function public.set_updated_at();

create table public.staff_notification_state (
  event_type text primary key,
  last_dispatched_at timestamptz,
  pending_count integer not null default 0 check (pending_count >= 0),
  updated_at timestamptz not null default now()
);

create trigger staff_notification_state_set_updated_at
  before update on public.staff_notification_state
  for each row
  execute function public.set_updated_at();

-- Atomic leading + trailing burst coalescing RPCs

create or replace function public.claim_staff_notification_dispatch(
  p_event_type text,
  p_cooldown_seconds integer
)
returns table (
  should_dispatch boolean,
  batch_count integer,
  retry_after_ms integer
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_cooldown interval := pg_catalog.make_interval(secs => pg_catalog.greatest(p_cooldown_seconds, 0));
  v_last timestamptz;
  v_pending integer;
  v_remaining_ms integer;
begin
  insert into public.staff_notification_state (event_type, last_dispatched_at, pending_count)
  values (p_event_type, null, 0)
  on conflict (event_type) do nothing;

  select s.last_dispatched_at, s.pending_count
    into v_last, v_pending
    from public.staff_notification_state s
   where s.event_type = p_event_type
     for update;

  if v_last is null or (v_now - v_last) >= v_cooldown then
    update public.staff_notification_state
       set last_dispatched_at = v_now,
           pending_count = 0
     where event_type = p_event_type;

    should_dispatch := true;
    batch_count := v_pending + 1;
    retry_after_ms := 0;
    return next;
    return;
  end if;

  update public.staff_notification_state
     set pending_count = v_pending + 1
   where event_type = p_event_type;

  v_remaining_ms := pg_catalog.greatest(
    1000,
    pg_catalog.ceil(
      pg_catalog.date_part('epoch', (v_last + v_cooldown) - v_now) * 1000
    )::integer
  );

  should_dispatch := false;
  batch_count := v_pending + 1;
  retry_after_ms := v_remaining_ms;
  return next;
end;
$$;

create or replace function public.flush_staff_notification_dispatch(
  p_event_type text,
  p_cooldown_seconds integer
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_cooldown interval := pg_catalog.make_interval(secs => pg_catalog.greatest(p_cooldown_seconds, 0));
  v_last timestamptz;
  v_pending integer;
begin
  select s.last_dispatched_at, s.pending_count
    into v_last, v_pending
    from public.staff_notification_state s
   where s.event_type = p_event_type
     for update;

  if not found or v_pending <= 0 then
    return 0;
  end if;

  if v_last is null or (v_now - v_last) >= v_cooldown then
    update public.staff_notification_state
       set last_dispatched_at = v_now,
           pending_count = 0
     where event_type = p_event_type;
    return v_pending;
  end if;

  return 0;
end;
$$;

-- Backend-only lockdown (RLS enabled with zero policies + explicit REVOKE from anon/authenticated)

alter table public.staff_push_subscriptions enable row level security;
alter table public.staff_notification_state enable row level security;

revoke all on table public.staff_push_subscriptions from public, anon, authenticated;
revoke all on table public.staff_notification_state from public, anon, authenticated;

revoke all on function public.claim_staff_notification_dispatch(text, integer) from public, anon, authenticated;
revoke all on function public.flush_staff_notification_dispatch(text, integer) from public, anon, authenticated;

grant all on table public.staff_push_subscriptions to service_role;
grant all on table public.staff_notification_state to service_role;

grant execute on function public.claim_staff_notification_dispatch(text, integer) to service_role;
grant execute on function public.flush_staff_notification_dispatch(text, integer) to service_role;
