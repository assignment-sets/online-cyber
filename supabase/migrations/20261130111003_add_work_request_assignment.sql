-- Add staff assignment tracking columns to work_requests
alter table public.work_requests
  add column assigned_staff_id uuid references public.staff_users(id) on delete set null,
  add column assigned_by_staff_id uuid references public.staff_users(id) on delete set null,
  add column assigned_at timestamptz;

-- Partial composite index for "Assigned to me" / per-staff queue queries and ON DELETE SET NULL FK scans
create index work_requests_assigned_staff_created_idx
  on public.work_requests (assigned_staff_id, created_at desc)
  where assigned_staff_id is not null;

-- Partial index for assigned_by_staff_id FK (prevents seq scans on staff deletion)
create index work_requests_assigned_by_staff_idx
  on public.work_requests (assigned_by_staff_id)
  where assigned_by_staff_id is not null;

-- Partial index for unassigned active queue lookups
create index work_requests_unassigned_active_idx
  on public.work_requests (created_at desc)
  where assigned_staff_id is null and status in ('PENDING', 'IN_PROGRESS');
