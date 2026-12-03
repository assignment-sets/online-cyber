-- Ensure each provider order/transaction reference maps to at most one payment row
-- so webhook and verify endpoints can finalize idempotently without races.
create unique index if not exists payments_provider_ref_unique_idx
  on public.payments (provider, provider_ref);
