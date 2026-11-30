-- Staff online presence tracking per active /admin browser tab/client
-- All database access happens exclusively from Next.js server routes via SUPABASE_SECRET_KEY (service_role).

create table public.staff_presence (
  staff_id uuid not null references public.staff_users(id) on delete cascade,
  client_id text not null check (char_length(client_id) between 8 and 128),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (staff_id, client_id)
);

create index staff_presence_last_seen_at_idx
  on public.staff_presence (last_seen_at desc);

-- Backend-only lockdown (RLS enabled with zero policies + explicit REVOKE from anon/authenticated)

alter table public.staff_presence enable row level security;

revoke all on table public.staff_presence from public, anon, authenticated;

grant all on table public.staff_presence to service_role;
