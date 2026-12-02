-- Fix SQL keyword `greatest(...)` (cannot be schema-qualified as `pg_catalog.greatest`)
-- in `claim_staff_notification_dispatch` and `flush_staff_notification_dispatch`.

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
  v_cooldown interval := pg_catalog.make_interval(secs => greatest(p_cooldown_seconds, 0));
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

  v_remaining_ms := greatest(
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
  v_cooldown interval := pg_catalog.make_interval(secs => greatest(p_cooldown_seconds, 0));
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

revoke all on function public.claim_staff_notification_dispatch(text, integer) from public, anon, authenticated;
revoke all on function public.flush_staff_notification_dispatch(text, integer) from public, anon, authenticated;

grant execute on function public.claim_staff_notification_dispatch(text, integer) to service_role;
grant execute on function public.flush_staff_notification_dispatch(text, integer) to service_role;
