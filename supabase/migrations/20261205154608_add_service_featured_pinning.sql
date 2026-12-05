-- Add featured pinning support for landing page Featured Services (max 6 displayed)
alter table public.services
  add column is_featured boolean not null default false;

create index services_featured_active_order_idx
  on public.services (display_order, name)
  where is_active = true and is_featured = true;
