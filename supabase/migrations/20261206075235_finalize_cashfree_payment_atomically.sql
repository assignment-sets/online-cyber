create function public.finalize_cashfree_payment(
  p_payment_id uuid,
  p_metadata jsonb,
  p_candidate_token text
)
returns table (
  request_id uuid,
  token text,
  request_status text,
  service_snapshot jsonb,
  total_amount_paise integer,
  amount_paid_paise integer,
  already_finalized boolean,
  token_issued boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  payment public.payments%rowtype;
  work_request public.work_requests%rowtype;
  issue_token boolean := false;
begin
  select p.* into strict payment
  from public.payments p
  where p.id = p_payment_id and p.provider = 'cashfree'
  for update;

  select wr.* into strict work_request
  from public.work_requests wr
  where wr.id = payment.request_id
  for no key update;

  if payment.status <> 'SUCCESS' then
    update public.payments p
    set status = 'SUCCESS', completed_at = now(), metadata = p_metadata
    where p.id = payment.id;
    if not found then
      raise exception 'Cashfree payment update affected no rows';
    end if;

    if payment.payment_type = 'advance' then
      issue_token := work_request.token is null;
      update public.work_requests wr
      set token = coalesce(wr.token, p_candidate_token),
          status = case
            when issue_token or wr.status = 'DRAFT_AWAITING_ADVANCE' then 'PENDING'
            else wr.status
          end,
          amount_paid_paise = wr.amount_paid_paise + payment.amount_paise,
          files_expire_at = null
      where wr.id = work_request.id
      returning wr.* into strict work_request;
    else
      update public.work_requests wr
      set amount_paid_paise = wr.amount_paid_paise + payment.amount_paise
      where wr.id = work_request.id
      returning wr.* into strict work_request;
    end if;
  end if;

  return query select work_request.id, work_request.token, work_request.status,
    work_request.service_snapshot, work_request.total_amount_paise,
    work_request.amount_paid_paise, payment.status = 'SUCCESS', issue_token;
end;
$$;

revoke execute on function public.finalize_cashfree_payment(uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.finalize_cashfree_payment(uuid, jsonb, text)
  to service_role;
