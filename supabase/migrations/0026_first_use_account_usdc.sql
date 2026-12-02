-- Admit first-use reports through the existing account payment transition.
-- Retain the first-use order key, frozen scope and existing owner delivery path.
-- The canceled Stripe intent identifies the order but is not its payment.
create or replace function public.account_usdc_transition(
  p_id uuid, p_revision bigint, p_next jsonb, p_state text
) returns boolean language plpgsql security invoker set search_path='' as $$
declare a public.payment_attempts%rowtype; previous text; order_key text; first_use boolean; order_intake jsonb;
begin
  select * into a from public.payment_attempts where rail_id=p_id and checkout_rail='usdc' for update;
  if not found or a.rail_revision <> p_revision then return false; end if;
  previous := coalesce(a.rail_state->>'state','waiting');
  if p_next is null or jsonb_typeof(p_next) <> 'object' or
     p_next->'quotedAt' is distinct from a.rail_state->'quotedAt' or
     p_next->'test' is distinct from a.rail_state->'test' or
     (a.rail_state ? 'attempt' and (
       ((a.rail_state->'attempt') - 'nextBlock') is distinct from ((p_next->'attempt') - 'nextBlock'))) or
     (a.rail_state ? 'receipt' and
       ((a.rail_state->'receipt') - 'refund') is distinct from ((p_next->'receipt') - 'refund')) then
    raise exception 'original payment identity changed';
  end if;
  if coalesce(p_next->>'state','waiting') is distinct from p_state or not (
    (p_state=previous) or (previous='waiting' and p_state='seen') or
    (previous='seen' and p_state in ('paid','held')) or (previous in ('paid','held') and p_state='refund_pending') or
    (previous='refund_pending' and p_state in ('refunded','held'))) then
    raise exception 'invalid payment transition';
  end if;
  first_use := a.offer = 'agent_first_use_report';
  order_key := 'order_' || case when first_use then a.stripe_payment_intent else a.id end;
  if p_state='paid' and previous='seen' then
    if a.status <> 'open' or a.intake_snapshot is null or a.intake_hash is null or
       p_next->'receipt'->>'amount' is distinct from (a.amount::bigint*10000)::text or
       lower(p_next->'receipt'->>'payer') is distinct from lower(a.rail_state->'attempt'->>'payer') or
       p_next->'receipt'->>'nonce' is distinct from a.rail_state->'attempt'->>'nonce' then raise exception 'purchase facts changed'; end if;
    order_intake := jsonb_build_object('details',a.intake_snapshot->>'details');
    if first_use then
      if a.stripe_payment_intent is null or a.stripe_payment_intent !~ '^pi_[A-Za-z0-9_]{1,128}$' or
         a.amount <> 4900 or a.currency <> 'usd' or a.upload_path <> '' or
         nullif(a.intake_snapshot->>'targetUrl','') is null or
         nullif(a.intake_snapshot->>'details','') is null or
         a.intake_snapshot->>'uploadPath' is distinct from '' then raise exception 'first-use purchase facts changed'; end if;
      order_intake := order_intake || jsonb_build_object('targetUrl',a.intake_snapshot->>'targetUrl');
    end if;
    insert into public.orders(id,user_id,offer,label,amount,currency,status,upload_path,meta)
      values(order_key,a.user_id,a.offer,a.stripe_create_params->'metadata'->>'label',a.amount,a.currency,'received',
        nullif(a.intake_snapshot->>'uploadPath',''),jsonb_build_object('receipt_email',a.stripe_create_params->>'receipt_email',
          'payment_attempt_id',a.id,'payment_method','base_usdc','payment_receipt',p_next->'receipt',
          'intake',order_intake) ||
          case when first_use and a.rail_state->'test' = 'true'::jsonb then '{"test":true}'::jsonb else '{}'::jsonb end);
    update public.profiles set payment_status='paid' where id=a.user_id;
  elsif p_state='refund_pending' and previous='paid' then
    update public.orders set status='review' where id=order_key;
  elsif p_state='refunded' and previous='refund_pending' then
    update public.orders set status='refunded',meta=meta||jsonb_build_object('refund_receipt',p_next->'refund'->'evidence') where id=order_key;
  end if;
  update public.payment_attempts set rail_state=p_next,rail_revision=rail_revision+1,
    status=case when p_state='paid' then 'succeeded' else status end, updated_at=now() where id=a.id;
  return true;
end $$;
revoke all on function public.account_usdc_transition(uuid,bigint,jsonb,text) from public, anon, authenticated;
grant execute on function public.account_usdc_transition(uuid,bigint,jsonb,text) to service_role;
