-- Sync public.payments.status with Cashfree Payment Gateway canonical payment_status values

alter table public.payments
  drop constraint if exists payments_status_check;

alter table public.payments
  add constraint payments_status_check
  check (
    status in (
      'PENDING',
      'SUCCESS',
      'FAILED',
      'USER_DROPPED',
      'CANCELLED',
      'VOID',
      'NOT_ATTEMPTED',
      'FLAGGED',
      'INCOMPLETE',
      'EXPIRED'
    )
  );

-- Backfill existing FAILED rows whose metadata.payment_status recorded a more specific Cashfree state
update public.payments
set status = metadata->>'payment_status'
where status = 'FAILED'
  and metadata->>'payment_status' in (
    'USER_DROPPED',
    'CANCELLED',
    'VOID',
    'NOT_ATTEMPTED',
    'FLAGGED',
    'INCOMPLETE',
    'EXPIRED'
  );
