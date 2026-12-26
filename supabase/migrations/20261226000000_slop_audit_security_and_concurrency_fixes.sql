-- 20261226000000_slop_audit_security_and_concurrency_fixes.sql
-- Additive forward-only security, authorization, and concurrency fixes from Pass 2 audit.
-- Never modifies historical migrations; preserves all existing function signatures and ACLs.
--
-- Covers HIGH findings:
--   shelv__c0765: public.commit_routine_proposal (per-user advisory lock + conflict check)
--   shelv__c0770: public.check_ins.routine_id ownership enforcement (RLS + BEFORE trigger)
--   shelv__c0777: public.apply_stripe_membership_event (per-user advisory lock)
--   shelv__c0791: concierge.payment_evidence_commit_v1_core & _v2 (lock + re-read FOR UPDATE + state='reserved' guard)
--   shelv__c0799: public.concierge_service_write (write-mode flag on care actions + revoked guard on admin actions)
--
-- Covers MEDIUM findings:
--   shelv__c0772: public.resolve_catalog_product (ON CONFLICT DO NOTHING fallback)
--   shelv__c0773: public.founder_publish_routine (integer replay version + lock + operation/target filter)
--   shelv__c0775: public.founder_review_formula (lock + op filter + rejected empty-ingredients guard)
--   shelv__c0776: public.founder_transition_refill / founder_add_member_note / founder_resolve_task (lock + op filter)
--   shelv__c0779: public.founder_resolve_task (guard product_identity tasks)
--   shelv__c0792: public.concierge_write (validate recommendations is JSON array before jsonb_array_elements)

begin;

-- ============================================================================
-- 1. shelv__c0765: public.commit_routine_proposal
-- ============================================================================
create or replace function public.commit_routine_proposal(
  p_user_id uuid,
  p_version int,
  p_summary_sentence text,
  p_founder_notes text default null,
  p_products jsonb default '[]'::jsonb,
  p_routine_items jsonb default '[]'::jsonb,
  p_user_products jsonb default '[]'::jsonb,
  p_task_notes text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_routine_id uuid;
  v_existing_routine record;
  v_prod jsonb;
  v_item jsonb;
  v_up jsonb;
  v_resolved_prod_id uuid;
begin
  if p_user_id is null then
    raise exception 'INVALID_ARGUMENT: p_user_id must not be null';
  end if;
  if p_version is null or p_version < 1 then
    raise exception 'INVALID_ARGUMENT: p_version must be a positive integer';
  end if;

  -- Serialize with create_routine_version and founder_create_manual_routine_draft.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text, 0)
  );

  -- 1. Idempotency Check under the per-user lock.
  -- Do not report replayed:true for routines owned by a different workflow.
  select id, status, version
  into v_existing_routine
  from public.routines
  where user_id = p_user_id
    and version = p_version;

  if found then
    if v_existing_routine.status = 'awaiting_review'
       and not exists (
         select 1
         from public.founder_operation_log
         where target_type = 'routine'
           and target_id = v_existing_routine.id
           and operation in ('manual_routine_draft_created', 'routine_published')
       ) then
      return jsonb_build_object(
        'routine_id', v_existing_routine.id,
        'status', v_existing_routine.status,
        'version', v_existing_routine.version,
        'replayed', true
      );
    end if;

    raise exception 'ROUTINE_VERSION_CONFLICT: Routine version % already exists', p_version;
  end if;

  -- 2. Normalize & upsert catalog products with Catalog Provenance Invariants
  if p_products is not null and jsonb_array_length(p_products) > 0 then
    for v_prod in select * from jsonb_array_elements(p_products) loop
      insert into public.products (
        brand,
        name,
        category,
        key_actives,
        full_ingredients,
        retail_price_approx,
        is_catalog_standard
      ) values (
        trim(v_prod->>'brand'),
        trim(v_prod->>'name'),
        v_prod->>'category',
        case
          when coalesce((v_prod->>'is_catalog_standard')::boolean, false) = true then
            coalesce((select array_agg(x) from jsonb_array_elements_text(v_prod->'key_actives') as x), '{}'::text[])
          else '{}'::text[]
        end,
        case
          when coalesce((v_prod->>'is_catalog_standard')::boolean, false) = true then
            coalesce((select array_agg(x) from jsonb_array_elements_text(v_prod->'full_ingredients') as x), '{}'::text[])
          else '{}'::text[]
        end,
        case
          when coalesce((v_prod->>'is_catalog_standard')::boolean, false) = true then
            (v_prod->>'retail_price_approx')::numeric
          else null
        end,
        coalesce((v_prod->>'is_catalog_standard')::boolean, false)
      )
      on conflict (lower(trim(brand)), lower(trim(name)))
      do update set
        category = case
          when products.is_catalog_standard = true then products.category
          else coalesce(excluded.category, products.category)
        end,
        key_actives = case
          when products.is_catalog_standard = true then products.key_actives
          when excluded.is_catalog_standard = true then excluded.key_actives
          else products.key_actives
        end,
        full_ingredients = case
          when products.is_catalog_standard = true then products.full_ingredients
          when excluded.is_catalog_standard = true then excluded.full_ingredients
          else products.full_ingredients
        end,
        retail_price_approx = case
          when products.is_catalog_standard = true then products.retail_price_approx
          when excluded.is_catalog_standard = true then excluded.retail_price_approx
          else products.retail_price_approx
        end,
        is_catalog_standard = products.is_catalog_standard or excluded.is_catalog_standard,
        updated_at = now();
    end loop;
  end if;

  -- 3. Insert routine in 'awaiting_review' status
  insert into public.routines (
    user_id,
    version,
    status,
    summary_sentence,
    founder_notes,
    created_at,
    updated_at
  ) values (
    p_user_id,
    p_version,
    'awaiting_review',
    p_summary_sentence,
    p_founder_notes,
    now(),
    now()
  )
  returning id into v_routine_id;

  -- 4. Insert routine items with resolved product_id
  if p_routine_items is not null and jsonb_array_length(p_routine_items) > 0 then
    for v_item in select * from jsonb_array_elements(p_routine_items) loop
      v_resolved_prod_id := null;
      if (v_item->>'product_id') is not null and (v_item->>'product_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select id into v_resolved_prod_id from public.products where id = (v_item->>'product_id')::uuid;
      end if;

      if v_resolved_prod_id is null then
        select id into v_resolved_prod_id
        from public.products
        where lower(trim(brand)) = lower(trim(v_item->>'brand'))
          and lower(trim(name)) = lower(trim(v_item->>'product_name'))
        limit 1;
      end if;

      if v_resolved_prod_id is null then
        raise exception 'PRODUCT_RESOLUTION_FAILED: Product % by % cannot be resolved in catalog',
          v_item->>'product_name', v_item->>'brand';
      end if;

      insert into public.routine_items (
        routine_id,
        order_index,
        timing,
        product_id,
        product_name,
        brand,
        category,
        amount,
        area,
        days,
        purpose,
        why_chosen,
        watch_for,
        created_at
      ) values (
        v_routine_id,
        (v_item->>'order_index')::int,
        v_item->>'timing',
        v_resolved_prod_id,
        v_item->>'product_name',
        v_item->>'brand',
        v_item->>'category',
        v_item->>'amount',
        v_item->>'area',
        coalesce((select array_agg(x) from jsonb_array_elements_text(v_item->'days') as x), '{}'::text[]),
        v_item->>'purpose',
        v_item->>'why_chosen',
        v_item->>'watch_for',
        now()
      );
    end loop;
  end if;

  -- 5. Insert / upsert user_products decisions with Provenance Preservation
  if p_user_products is not null and jsonb_array_length(p_user_products) > 0 then
    for v_up in select * from jsonb_array_elements(p_user_products) loop
      v_resolved_prod_id := null;
      if (v_up->>'product_id') is not null and (v_up->>'product_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select id into v_resolved_prod_id from public.products where id = (v_up->>'product_id')::uuid;
      end if;

      if v_resolved_prod_id is null and (v_up->>'detected_brand') is not null and (v_up->>'detected_name') is not null then
        select id into v_resolved_prod_id
        from public.products
        where lower(trim(brand)) = lower(trim(v_up->>'detected_brand'))
          and lower(trim(name)) = lower(trim(v_up->>'detected_name'))
        limit 1;
      end if;

      insert into public.user_products (
        user_id,
        product_id,
        detected_brand,
        detected_name,
        action,
        action_reason,
        frequency_nights_per_week,
        is_confirmed_by_user,
        created_at
      ) values (
        p_user_id,
        v_resolved_prod_id,
        v_up->>'detected_brand',
        v_up->>'detected_name',
        v_up->>'action',
        v_up->>'action_reason',
        (v_up->>'frequency_nights_per_week')::int,
        coalesce((v_up->>'is_confirmed_by_user')::boolean, false),
        now()
      )
      on conflict (user_id, product_id) where product_id is not null
      do update set
        action = excluded.action,
        action_reason = excluded.action_reason,
        frequency_nights_per_week = excluded.frequency_nights_per_week,
        is_confirmed_by_user = case
          when user_products.is_confirmed_by_user = true then true
          else excluded.is_confirmed_by_user
        end;
    end loop;
  end if;

  -- 6. Update pending founder review task notes
  update public.founder_review_tasks
  set notes = p_task_notes
  where user_id = p_user_id
    and task_type = 'initial_routine'
    and status = 'pending';

  return jsonb_build_object(
    'routine_id', v_routine_id,
    'status', 'awaiting_review',
    'version', p_version,
    'replayed', false
  );
end;
$$;

revoke execute on function public.commit_routine_proposal(uuid, int, text, text, jsonb, jsonb, jsonb, text) from public;
revoke execute on function public.commit_routine_proposal(uuid, int, text, text, jsonb, jsonb, jsonb, text) from anon;
revoke execute on function public.commit_routine_proposal(uuid, int, text, text, jsonb, jsonb, jsonb, text) from authenticated;
grant execute on function public.commit_routine_proposal(uuid, int, text, text, jsonb, jsonb, jsonb, text) to service_role;

-- ============================================================================
-- 2. shelv__c0770: Enforce public.check_ins.routine_id ownership
-- ============================================================================
create or replace function private.validate_check_in_routine_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.routine_id is not null and not exists (
    select 1
    from public.routines r
    where r.id = new.routine_id
      and r.user_id = new.user_id
  ) then
    raise exception 'CHECK_IN_ROUTINE_OWNER_MISMATCH';
  end if;
  return new;
end;
$$;

revoke all on function private.validate_check_in_routine_owner() from public, anon, authenticated;

drop trigger if exists check_ins_validate_routine_owner on public.check_ins;
create trigger check_ins_validate_routine_owner
  before insert or update of routine_id, user_id on public.check_ins
  for each row execute function private.validate_check_in_routine_owner();

drop policy if exists check_ins_insert_own on public.check_ins;
create policy check_ins_insert_own on public.check_ins for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and (select public.current_member_is_active())
    and (
      routine_id is null
      or exists (
        select 1
        from public.routines r
        where r.id = routine_id
          and r.user_id = user_id
      )
    )
  );

-- ============================================================================
-- 3. shelv__c0777: Per-user advisory lock in apply_stripe_membership_event
-- ============================================================================
create or replace function public.apply_stripe_membership_event(
  p_event_id text,
  p_event_type text,
  p_event_created_at timestamptz,
  p_user_id uuid default null,
  p_customer_email text default null,
  p_stripe_customer_id text default null,
  p_stripe_subscription_id text default null,
  p_stripe_subscription_status text default null,
  p_stripe_price_id text default null,
  p_cancel_at_period_end boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := p_user_id;
  v_bound_user_id uuid;
  v_customer_user_id uuid;
  v_email_user_id uuid;
  v_email_matches integer;
  v_membership public.memberships%rowtype;
  v_canonical_status text;
  v_existing_result jsonb;
begin
  if current_user <> 'service_role' and auth.role() <> 'service_role' then
    raise exception 'S5_SERVICE_ROLE_REQUIRED';
  end if;

  if p_event_id is null or p_event_id !~ '^evt_[A-Za-z0-9_]+$'
     or p_event_type is null or length(p_event_type) not between 1 and 120
     or p_event_created_at is null then
    raise exception 'S5_INVALID_EVENT';
  end if;

  if p_stripe_customer_id is not null and p_stripe_customer_id !~ '^cus_[A-Za-z0-9_]+$' then
    raise exception 'S5_INVALID_CUSTOMER_ID';
  end if;
  if p_stripe_subscription_id is not null and p_stripe_subscription_id !~ '^sub_[A-Za-z0-9_]+$' then
    raise exception 'S5_INVALID_SUBSCRIPTION_ID';
  end if;
  if p_stripe_price_id is not null and p_stripe_price_id !~ '^price_[A-Za-z0-9_]+$' then
    raise exception 'S5_INVALID_PRICE_ID';
  end if;
  if p_stripe_subscription_status is null or p_stripe_subscription_status not in (
    'incomplete', 'incomplete_expired', 'trialing', 'active',
    'past_due', 'canceled', 'unpaid', 'paused'
  ) then
    raise exception 'S5_INVALID_SUBSCRIPTION_STATUS';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_event_id, 0));

  select jsonb_build_object(
    'applied', outcome = 'applied',
    'duplicate', true,
    'membershipId', membership_id,
    'status', null
  )
  into v_existing_result
  from public.stripe_webhook_events
  where event_id = p_event_id;

  if v_existing_result is not null then
    return v_existing_result;
  end if;

  if p_stripe_subscription_id is not null then
    select user_id into v_bound_user_id
    from public.memberships
    where stripe_subscription_id = p_stripe_subscription_id;
  end if;

  if p_stripe_customer_id is not null then
    if v_bound_user_id is not null and exists (
      select 1 from public.memberships
      where stripe_customer_id = p_stripe_customer_id
        and user_id <> v_bound_user_id
    ) then
      raise exception 'S5_STRIPE_IDENTITY_CONFLICT';
    end if;

    select user_id into v_customer_user_id
    from public.memberships
    where stripe_customer_id = p_stripe_customer_id;

    v_bound_user_id := coalesce(v_bound_user_id, v_customer_user_id);
  end if;

  if v_user_id is not null and v_bound_user_id is not null and v_user_id <> v_bound_user_id then
    raise exception 'S5_STRIPE_IDENTITY_CONFLICT';
  end if;
  v_user_id := coalesce(v_user_id, v_bound_user_id);

  if v_user_id is null and nullif(lower(trim(p_customer_email)), '') is not null then
    select count(*)
    into v_email_matches
    from public.profiles
    where lower(email) = lower(trim(p_customer_email));

    if v_email_matches > 1 then
      raise exception 'S5_AMBIGUOUS_CUSTOMER_EMAIL';
    end if;
    if v_email_matches = 1 then
      select id into v_email_user_id
      from public.profiles
      where lower(email) = lower(trim(p_customer_email));
    end if;
    v_user_id := v_email_user_id;
  end if;

  if v_user_id is null or not exists (
    select 1 from public.profiles where id = v_user_id
  ) then
    raise exception 'S5_MEMBER_NOT_FOUND';
  end if;

  -- Serialize concurrent distinct Stripe events for the same member, including initial insert.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('stripe-membership:' || v_user_id::text, 0)
  );

  select * into v_membership
  from public.memberships
  where user_id = v_user_id
  order by last_stripe_event_created_at desc nulls last, created_at desc
  limit 1
  for update;

  v_canonical_status := case
    when p_stripe_subscription_status in ('active', 'trialing') then 'active'
    when p_stripe_subscription_status in ('canceled', 'incomplete_expired') then 'cancelled'
    else 'paused'
  end;

  if v_membership.id is null then
    insert into public.memberships (
      user_id,
      tier,
      status,
      stripe_customer_id,
      stripe_subscription_id,
      stripe_price_id,
      stripe_subscription_status,
      cancel_at_period_end,
      last_stripe_event_created_at
    ) values (
      v_user_id,
      'founding_beta',
      v_canonical_status,
      p_stripe_customer_id,
      p_stripe_subscription_id,
      p_stripe_price_id,
      p_stripe_subscription_status,
      p_cancel_at_period_end,
      p_event_created_at
    )
    returning * into v_membership;
  elsif v_membership.last_stripe_event_created_at is not null
        and p_event_created_at < v_membership.last_stripe_event_created_at then
    insert into public.stripe_webhook_events (
      event_id, event_type, event_created_at, membership_id, outcome
    ) values (
      p_event_id, p_event_type, p_event_created_at, v_membership.id, 'ignored_stale'
    );

    return jsonb_build_object(
      'applied', false,
      'duplicate', false,
      'membershipId', v_membership.id,
      'status', v_membership.status
    );
  else
    update public.memberships
    set
      status = v_canonical_status,
      stripe_customer_id = coalesce(p_stripe_customer_id, stripe_customer_id),
      stripe_subscription_id = coalesce(p_stripe_subscription_id, stripe_subscription_id),
      stripe_price_id = coalesce(p_stripe_price_id, stripe_price_id),
      stripe_subscription_status = p_stripe_subscription_status,
      cancel_at_period_end = p_cancel_at_period_end,
      last_stripe_event_created_at = p_event_created_at
    where id = v_membership.id
    returning * into v_membership;
  end if;

  insert into public.stripe_webhook_events (
    event_id, event_type, event_created_at, membership_id, outcome
  ) values (
    p_event_id, p_event_type, p_event_created_at, v_membership.id, 'applied'
  );

  return jsonb_build_object(
    'applied', true,
    'duplicate', false,
    'membershipId', v_membership.id,
    'status', v_membership.status
  );
end;
$$;

revoke all on function public.apply_stripe_membership_event(
  text, text, timestamptz, uuid, text, text, text, text, text, boolean
) from public, anon, authenticated;
grant execute on function public.apply_stripe_membership_event(
  text, text, timestamptz, uuid, text, text, text, text, text, boolean
) to service_role;

-- ============================================================================
-- 4. shelv__c0791: Lock & re-read payment_evidence in commit v1_core and v2
-- ============================================================================
create or replace function concierge.payment_evidence_commit_v1_core(
  p_evidence_id uuid,
  p_request_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u uuid := concierge.actor();
  e concierge.payment_evidence;
  prior jsonb;
  payload jsonb := jsonb_build_object('evidenceId', p_evidence_id);
begin
  select * into e from concierge.payment_evidence where id = p_evidence_id;
  if not found then perform concierge.fail('not_found'); end if;
  perform concierge.access(e.client_id, null, true);
  if e.reserved_by <> u then perform concierge.fail('forbidden'); end if;
  prior := concierge.workflow_begin(u, e.client_id, p_request_id, 'evidence', 'complete', 0, payload);
  if prior is not null then return prior; end if;

  -- Re-read and lock the row after acquiring the workflow advisory locks.
  select * into e from concierge.payment_evidence where id = p_evidence_id for update;
  if not found then perform concierge.fail('not_found'); end if;
  if e.reserved_by <> u then perform concierge.fail('forbidden'); end if;

  if not exists(
    select 1
    from concierge.quotes q
    join concierge.quote_states s on s.quote_id = q.id
    join concierge.cases c on c.client_id = q.client_id
    where q.id = e.quote_id
      and s.status = 'payable'
      and ((q.money->>'productTotalCents')::bigint = 0 or q.publication_version = c.published_version)
  ) then
    perform concierge.fail('publication_conflict');
  end if;
  perform concierge.object_complete('concierge-payment-evidence', e.path, e.content_type, e.size_bytes);
  if e.state <> 'reserved' then perform concierge.fail('request_conflict'); end if;
  update concierge.payment_evidence set state = 'uploaded' where id = e.id and state = 'reserved';
  if not found then perform concierge.fail('request_conflict'); end if;
  return concierge.workflow_finish(
    u,
    e.client_id,
    p_request_id,
    'evidence',
    'complete',
    0,
    payload,
    jsonb_build_object('evidenceId', e.id, 'quoteId', e.quote_id, 'quoteVersion', e.quote_version, 'status', 'uploaded_unverified')
  );
end $$;

create or replace function public.concierge_payment_evidence_commit_v2(
  p_evidence_id uuid,
  p_request_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u uuid := concierge.actor();
  c uuid;
  result jsonb;
  oid uuid;
begin
  select client_id into c from concierge.payment_evidence where id = p_evidence_id;
  if c is null then perform concierge.fail('not_found'); end if;
  perform concierge.access(c, null, true);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('concierge:request:' || u::text || ':' || p_request_id::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('concierge:client:' || c::text, 0));
  result := concierge.payment_evidence_commit_v1_core(p_evidence_id, p_request_id);
  select option_id into oid from concierge.payment_evidence_options where evidence_id = p_evidence_id;
  if oid is null then perform concierge.fail('payment_method_conflict'); end if;
  return result || jsonb_build_object('schemaVersion', 2, 'paymentOptionId', oid);
end $$;

revoke all on function concierge.payment_evidence_commit_v1_core(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.concierge_payment_evidence_commit_v2(uuid, uuid) from public, anon, service_role;
grant execute on function public.concierge_payment_evidence_commit_v2(uuid, uuid) to authenticated;

-- ============================================================================
-- 5. shelv__c0799: public.concierge_service_write authorization hardening
--    - Care actions pass writing=true (requires status='active').
--    - Admin actions retain cancelled support (test_service_15) while rejecting revoked.
-- ============================================================================
create or replace function public.concierge_service_write(
  p_client_id uuid,
  p_action text,
  p_expected_revision bigint,
  p_request_id uuid,
  p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u uuid;
  enrollment_status text;
  prior jsonb;
  h concierge.service_heads;
  id uuid;
  basis jsonb;
  d concierge.instruction_drafts;
  pub concierge.instruction_publications;
  p concierge.retail_purchases;
  r concierge.return_cases;
  q concierge.quotes;
  s text;
  next_status text;
  policy jsonb;
  n bigint;
  cap bigint;
  got bigint;
  day date := (now() at time zone 'America/Chicago')::date;
  ver bigint;
  result jsonb;
begin
  -- Administration survives cancelled enrollment (not revoked); care edits require active enrollment.
  if p_action = 'request_return' then
    u := concierge.access(p_client_id);
  elsif p_action = 'publish_instruction_revision' then
    u := concierge.access(p_client_id, 'publish', true);
  elsif p_action in ('record_review', 'save_instruction_draft') then
    u := concierge.access(p_client_id, 'edit', true);
  elsif p_action = 'record_return_event' and p_payload->>'status' in ('retailer_funds_received', 'client_repaid') then
    u := concierge.access(p_client_id, 'confirm');
  elsif p_action in ('record_purchase', 'record_return_event', 'cancel_service') then
    u := concierge.access(p_client_id, 'edit');
  else
    perform concierge.fail('invalid_input');
  end if;

  if p_action in ('request_return', 'record_purchase', 'record_return_event', 'cancel_service') then
    select e.status into enrollment_status
    from concierge.enrollments e
    where e.client_id = p_client_id
    for share;
    if not found or enrollment_status = 'revoked' then
      perform concierge.fail('forbidden');
    end if;
  end if;

  if p_action in ('record_review', 'save_instruction_draft', 'publish_instruction_revision') then
    perform concierge.checkin_guard(p_client_id);
  end if;
  if p_action = 'publish_instruction_revision' and not concierge.service_active(p_client_id) then
    perform concierge.fail('forbidden');
  end if;
  if p_action in ('record_review', 'save_instruction_draft', 'publish_instruction_revision')
     and exists(select 1 from concierge.service_cancellations where client_id = p_client_id and (data->>'supportEndsOn')::date <= day) then
    perform concierge.fail('forbidden');
  end if;

  prior := concierge.workflow_begin(u, p_client_id, p_request_id, 'service', p_action, p_expected_revision, p_payload);
  if prior is not null then return prior; end if;

  perform concierge.validate_presentation_shape(p_payload, concierge.service_payload_shape(p_action));
  insert into concierge.service_heads(client_id) values(p_client_id) on conflict do nothing;
  select * into h from concierge.service_heads where client_id = p_client_id for update;
  if h.revision <> p_expected_revision then perform concierge.fail('revision_conflict'); end if;

  if p_action = 'record_review' then
    if concierge.day(p_payload, 'occurredOn') > day or (p_payload->>'nextReviewOn')::date < concierge.day(p_payload, 'occurredOn') then
      perform concierge.fail('invalid_input');
    end if;
    insert into concierge.service_reviews(client_id, data, actor_id)
    values(p_client_id, p_payload - 'privateNote', u)
    returning service_reviews.id into id;
    if nullif(concierge.trim_text(p_payload->>'privateNote'), '') is not null then
      insert into concierge.service_review_private values(id, p_payload->>'privateNote');
    end if;
  elsif p_action in ('save_instruction_draft', 'publish_instruction_revision') then
    if p_action = 'save_instruction_draft' then
      basis := concierge.active_instruction_basis(p_client_id, p_payload->>'slot');
      if basis is null
         or basis->>'productId' <> p_payload->>'productId'
         or concierge.integer(p_payload, 'planVersion') <> (select published_version from concierge.cases where client_id = p_client_id) then
        perform concierge.fail('instruction_conflict');
      end if;
      select coalesce(max(x.version), 0) into ver
      from concierge.instruction_publications x
      join concierge.instruction_drafts dd on dd.id = x.draft_id
      where dd.client_id = p_client_id
        and dd.source = basis->'source'
        and dd.data->>'slot' = p_payload->>'slot'
        and dd.data->>'productId' = p_payload->>'productId';
      if concierge.integer(p_payload, 'baseInstructionVersion') <> ver then
        perform concierge.fail('instruction_conflict');
      end if;
      if concierge.day(p_payload, 'effectiveOn') > day then
        perform concierge.fail('invalid_input');
      end if;
      if p_payload->>'reviewId' is not null
         and not exists(select 1 from concierge.service_reviews where client_id = p_client_id and service_reviews.id = (p_payload->>'reviewId')::uuid) then
        perform concierge.fail('not_found');
      end if;
      insert into concierge.instruction_drafts(client_id, data, source, original_started_on, actor_id)
      values(
        p_client_id,
        p_payload,
        basis->'source',
        (select started_on from concierge.activations where client_id = p_client_id and version = (basis->'source'->>'publicationVersion')::integer and recommendation_id = basis->'source'->>'recommendationId' order by activations.id desc limit 1),
        u
      )
      returning instruction_drafts.id into id;
    else
      select * into d from concierge.instruction_drafts where client_id = p_client_id and instruction_drafts.id = (p_payload->>'draftId')::uuid;
      if not found then perform concierge.fail('not_found'); end if;
      basis := concierge.active_instruction_basis(p_client_id, d.data->>'slot');
      select coalesce(max(x.version), 0) into ver
      from concierge.instruction_publications x
      join concierge.instruction_drafts dd on dd.id = x.draft_id
      where dd.client_id = p_client_id
        and dd.source = d.source
        and dd.data->>'slot' = d.data->>'slot'
        and dd.data->>'productId' = d.data->>'productId';
      if basis is null
         or basis->>'productId' <> d.data->>'productId'
         or basis->'source' <> d.source
         or (d.data->>'planVersion')::bigint <> (select published_version from concierge.cases where client_id = p_client_id)
         or (d.data->>'baseInstructionVersion')::bigint <> ver
         or exists(select 1 from concierge.instruction_publications where draft_id = d.id) then
        perform concierge.fail('instruction_conflict');
      end if;
      insert into concierge.instruction_publications(client_id, draft_id, version, actor_id)
      values(p_client_id, d.id, ver + 1, u)
      returning instruction_publications.id into id;
    end if;
  elsif p_action = 'record_purchase' then
    if exists(
      select 1
      from concierge.retail_purchases rp
      join concierge.retail_purchase_private x on x.purchase_id = rp.id
      where rp.client_id = p_client_id
        and rp.data->>'productId' = p_payload->>'productId'
        and (x.order_reference = p_payload->>'orderReference' or x.receipt_reference = p_payload->>'receiptReference')
    ) then
      perform concierge.fail('purchase_conflict');
    end if;
    if concierge.day(p_payload, 'purchasedOn') > day
       or (p_payload->>'deliveredOn')::date > day
       or (p_payload->>'deliveredOn')::date < concierge.day(p_payload, 'purchasedOn')
       or (p_payload->'policy'->>'checkedOn')::date > day then
      perform concierge.fail('invalid_input');
    end if;
    if (p_payload->>'quantity')::bigint * (p_payload->>'unitPriceCents')::bigint + (p_payload->>'taxCents')::bigint + (p_payload->>'shippingCents')::bigint > 100000000 then
      perform concierge.fail('invalid_input');
    end if;
    if p_payload->>'quoteId' is not null then
      select * into q from concierge.quotes where client_id = p_client_id and quotes.id = (p_payload->>'quoteId')::uuid;
      if not found
         or not exists(select 1 from concierge.payment_confirmations where quote_id = q.id and product_cents > 0)
         or not exists(
           select 1
           from jsonb_array_elements(q.money->'items') j(i)
           join concierge.publications pp on pp.client_id = p_client_id and pp.version = q.publication_version
           cross join lateral jsonb_array_elements(pp.recommendations) j2(rec)
           where i->>'recommendationId' = p_payload->>'recommendationId'
             and rec->>'id' = i->>'recommendationId'
             and rec->>'proposedProductId' = p_payload->>'productId'
             and (i->>'quantity')::bigint = (p_payload->>'quantity')::bigint
             and (i->>'unitPriceCents')::bigint = (p_payload->>'unitPriceCents')::bigint
         )
         or (q.money->>'taxCents')::bigint < (p_payload->>'taxCents')::bigint + coalesce((select sum((data->>'taxCents')::bigint) from concierge.retail_purchases where client_id = p_client_id and data->>'quoteId' = p_payload->>'quoteId'), 0)
         or (q.money->>'shippingCents')::bigint < (p_payload->>'shippingCents')::bigint + coalesce((select sum((data->>'shippingCents')::bigint) from concierge.retail_purchases where client_id = p_client_id and data->>'quoteId' = p_payload->>'quoteId'), 0) then
        perform concierge.fail('purchase_conflict');
      end if;
      if exists(select 1 from concierge.retail_purchases where client_id = p_client_id and data->>'quoteId' = p_payload->>'quoteId' and data->>'recommendationId' = p_payload->>'recommendationId') then
        perform concierge.fail('purchase_conflict');
      end if;
    elsif p_payload->>'recommendationId' is not null then
      perform concierge.fail('invalid_input');
    end if;
    insert into concierge.retail_purchases(client_id, data, actor_id)
    values(p_client_id, p_payload - array['orderReference', 'receiptReference', 'termsDisclosed'], u)
    returning retail_purchases.id into id;
    insert into concierge.retail_purchase_private values(id, p_payload->>'orderReference', p_payload->>'receiptReference');
  elsif p_action = 'request_return' then
    select * into p from concierge.retail_purchases where client_id = p_client_id and retail_purchases.id = (p_payload->>'purchaseId')::uuid;
    if not found then perform concierge.fail('not_found'); end if;
    select coalesce(sum((data->>'quantity')::bigint), 0) into n from concierge.return_cases where purchase_id = p.id and concierge.return_status(return_cases.id) <> 'declined';
    if n + (p_payload->>'quantity')::bigint > (p.data->>'quantity')::bigint then perform concierge.fail('return_quantity_exceeded'); end if;
    insert into concierge.return_cases(client_id, purchase_id, data, actor_id)
    values(p_client_id, p.id, p_payload - 'purchaseId', u)
    returning return_cases.id into id;
  elsif p_action = 'record_return_event' then
    select * into r from concierge.return_cases where client_id = p_client_id and return_cases.id = (p_payload->>'returnId')::uuid;
    if not found then perform concierge.fail('not_found'); end if;
    select * into p from concierge.retail_purchases where retail_purchases.id = r.purchase_id;
    s := concierge.return_status(r.id);
    next_status := p_payload->>'status';
    policy := p.data->'policy';
    if not (
      (s = 'requested' and next_status = 'reviewing')
      or (s = 'reviewing' and next_status in ('authorized', 'declined'))
      or (s = 'authorized' and next_status in ('awaiting_return', 'in_transit', 'retailer_reviewing'))
      or (s = 'awaiting_return' and next_status in ('in_transit', 'retailer_reviewing'))
      or (s = 'in_transit' and next_status = 'retailer_reviewing')
      or (s = 'retailer_reviewing' and next_status = 'retailer_funds_received')
      or (s = 'retailer_funds_received' and next_status = 'client_repaid')
    ) then
      perform concierge.fail('return_transition');
    end if;
    if next_status = 'authorized' and (
      policy->>'finalSale' = 'true'
      or (r.data->>'condition' <> 'unopened' and policy->>'openedAllowed' is distinct from 'true')
      or (policy->>'returnBy')::date < day
      or (policy->>'shipBy')::date < day
      or p_payload->>'policyCheckedOn' is null
      or (p_payload->>'policyCheckedOn')::date <> day
    ) then
      perform concierge.fail('return_ineligible');
    end if;
    if next_status in ('in_transit', 'awaiting_return') and (policy->>'shipBy')::date < day then
      perform concierge.fail('return_ineligible');
    end if;
    cap := (r.data->>'quantity')::bigint * (p.data->>'unitPriceCents')::bigint
      + (((p.data->>'taxCents')::bigint + (p.data->>'shippingCents')::bigint) * (r.data->>'quantity')::bigint + (p.data->>'quantity')::bigint - 1) / (p.data->>'quantity')::bigint;
    select coalesce(sum((e.data->>'retailerRefundCents')::bigint), 0) into n
    from concierge.return_events e
    join concierge.return_cases rc on rc.id = e.return_id
    where rc.purchase_id = p.id and rc.id <> r.id;
    cap := least(cap, (p.data->>'quantity')::bigint * (p.data->>'unitPriceCents')::bigint + (p.data->>'taxCents')::bigint + (p.data->>'shippingCents')::bigint - n);
    if (p_payload->>'expectedRefundCents')::bigint > cap or (p_payload->>'retailerRefundCents')::bigint > cap then
      perform concierge.fail('refund_exceeded');
    end if;
    if (next_status = 'retailer_funds_received') <> (p_payload->>'retailerRefundCents' is not null)
       or (next_status = 'client_repaid') <> (p_payload->>'clientRepaidCents' is not null) then
      perform concierge.fail('invalid_input');
    end if;
    if next_status = 'client_repaid' then
      select (data->>'retailerRefundCents')::bigint into got from concierge.return_events where return_id = r.id and data->>'status' = 'retailer_funds_received';
      if (p_payload->>'clientRepaidCents')::bigint <> got then perform concierge.fail('refund_exceeded'); end if;
    end if;
    insert into concierge.return_events(client_id, return_id, data, actor_id)
    values(p_client_id, r.id, p_payload - array['returnId', 'privateReference'], u)
    returning return_events.id into id;
    insert into concierge.return_event_private values(id, p_payload->>'privateReference');
  elsif p_action = 'cancel_service' then
    if exists(select 1 from concierge.service_cancellations where client_id = p_client_id) then perform concierge.fail('request_conflict'); end if;
    if p_payload->>'kind' = 'period_end' and (p_payload->>'supportEndsOn')::date is distinct from (select max(ends_on) from concierge.service_periods where client_id = p_client_id and starts_on is not null) then
      perform concierge.fail('invalid_input');
    end if;
    if p_payload->>'kind' = 'early_departure' and (
      (p_payload->>'supportEndsOn')::date < day
      or (p_payload->>'supportEndsOn')::date > coalesce((select max(ends_on) from concierge.service_periods where client_id = p_client_id), day)
    ) then
      perform concierge.fail('invalid_input');
    end if;
    insert into concierge.service_cancellations(client_id, data, actor_id)
    values(p_client_id, p_payload - 'confirmedWithClient', u)
    returning service_cancellations.id into id;
    update concierge.quote_states st
    set status = 'superseded'
    from concierge.quotes qq
    where qq.id = st.quote_id
      and qq.client_id = p_client_id
      and st.status = 'payable'
      and (qq.money->>'serviceCents')::bigint > 0;
  end if;

  update concierge.service_heads set revision = revision + 1 where client_id = p_client_id returning * into h;
  result := jsonb_build_object('revision', h.revision, 'operation', p_action, 'entityId', id);
  return concierge.workflow_finish(u, p_client_id, p_request_id, 'service', p_action, p_expected_revision, p_payload, result);
exception when invalid_text_representation or numeric_value_out_of_range then
  perform concierge.fail('invalid_input');
  return null;
end $$;

revoke all on function public.concierge_service_write(uuid, text, bigint, uuid, jsonb) from public, anon, service_role;
grant execute on function public.concierge_service_write(uuid, text, bigint, uuid, jsonb) to authenticated;

-- ============================================================================
-- 6. shelv__c0772 (MEDIUM): Conflict-safe insert in public.resolve_catalog_product
-- ============================================================================
create or replace function public.resolve_catalog_product(
  p_brand text,
  p_name text,
  p_category text
)
returns public.products
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_product public.products;
  v_identity text;
begin
  if nullif(trim(p_brand), '') is null or nullif(trim(p_name), '') is null then
    raise exception 'Catalog product brand and name are required';
  end if;

  if p_category not in (
    'cleanser', 'toner', 'treatment', 'serum', 'moisturizer', 'sunscreen',
    'oil', 'mask', 'deodorant', 'body_care', 'hair_care', 'other'
  ) then
    raise exception 'Invalid catalog product category';
  end if;

  v_identity := lower(trim(p_brand)) || ':' || lower(trim(p_name));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_identity, 0));

  insert into public.products (
    brand,
    name,
    category,
    key_actives,
    full_ingredients,
    cautions,
    is_catalog_standard
  ) values (
    trim(p_brand),
    trim(p_name),
    p_category,
    '{}',
    '{}',
    '{}',
    false
  )
  on conflict (lower(trim(brand)), lower(trim(name))) do nothing
  returning * into v_product;

  if v_product.id is null then
    select * into v_product
    from public.products
    where lower(trim(brand)) = lower(trim(p_brand))
      and lower(trim(name)) = lower(trim(p_name))
    order by created_at, id
    limit 1;
  end if;

  return v_product;
end;
$$;

revoke all on function public.resolve_catalog_product(text, text, text) from public, anon, authenticated;
grant execute on function public.resolve_catalog_product(text, text, text) to service_role;

-- ============================================================================
-- 7. shelv__c0773, c0775, c0776, c0779 (MEDIUM): S4 founder RPC hardening
-- ============================================================================
create or replace function public.founder_publish_routine(
  p_actor_user_id uuid,
  p_source_routine_id uuid,
  p_summary_sentence text,
  p_items jsonb,
  p_founder_notes text,
  p_request_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_source public.routines;
  v_published public.routines;
  v_existing_log public.founder_operation_log;
begin
  perform private.assert_active_founder(p_actor_user_id);
  if p_request_id is null then raise exception 'REQUEST_ID_REQUIRED'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text || ':' || p_request_id::text, 0)
  );

  select * into v_existing_log
  from public.founder_operation_log
  where actor_user_id = p_actor_user_id and request_id = p_request_id;
  if found then
    if v_existing_log.operation <> 'routine_published' or v_existing_log.target_type <> 'routine' then
      raise exception 'REQUEST_CONFLICT';
    end if;
    return jsonb_build_object(
      'routine_id', v_existing_log.target_id,
      'version', (v_existing_log.details ->> 'version')::integer,
      'replayed', true
    );
  end if;

  select * into v_source from public.routines where id = p_source_routine_id for update;
  if not found then raise exception 'ROUTINE_NOT_FOUND'; end if;
  if v_source.status <> 'awaiting_review' then raise exception 'ROUTINE_NOT_AWAITING_REVIEW'; end if;
  if nullif(trim(p_summary_sentence), '') is null then raise exception 'ROUTINE_SUMMARY_REQUIRED'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ROUTINE_ITEMS_REQUIRED';
  end if;
  if p_founder_notes is not null and length(p_founder_notes) > 4000 then
    raise exception 'FOUNDER_NOTES_TOO_LONG';
  end if;

  select * into v_published
  from public.create_routine_version(
    v_source.user_id,
    trim(p_summary_sentence),
    p_items,
    'published',
    nullif(trim(coalesce(p_founder_notes, '')), ''),
    now()
  );

  update public.routines
  set status = 'approved', founder_notes = nullif(trim(coalesce(p_founder_notes, '')), '')
  where id = v_source.id;

  update public.founder_review_tasks
  set status = 'completed'
  where user_id = v_source.user_id
    and task_type in ('initial_routine', 'routine_adjustment')
    and status = 'pending';

  insert into public.founder_operation_log (
    actor_user_id, operation, target_type, target_id, request_id, details
  ) values (
    p_actor_user_id,
    'routine_published',
    'routine',
    v_published.id,
    p_request_id,
    jsonb_build_object(
      'source_routine_id', v_source.id,
      'member_id', v_source.user_id,
      'version', v_published.version
    )
  );

  return jsonb_build_object(
    'routine_id', v_published.id,
    'version', v_published.version,
    'replayed', false
  );
end;
$$;

create or replace function public.founder_transition_refill(
  p_actor_user_id uuid,
  p_refill_id uuid,
  p_next_status text,
  p_carrier text,
  p_tracking_number text,
  p_tracking_url text,
  p_estimated_delivery timestamptz,
  p_request_id uuid
)
returns public.refill_requests
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_refill public.refill_requests;
  v_existing_log public.founder_operation_log;
begin
  perform private.assert_active_founder(p_actor_user_id);
  if p_request_id is null then raise exception 'REQUEST_ID_REQUIRED'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text || ':' || p_request_id::text, 0)
  );

  select * into v_existing_log
  from public.founder_operation_log
  where actor_user_id = p_actor_user_id and request_id = p_request_id;
  if found then
    if v_existing_log.operation <> 'refill_transitioned' or v_existing_log.target_type <> 'refill_request' then
      raise exception 'REQUEST_CONFLICT';
    end if;
    select * into v_refill from public.refill_requests where id = v_existing_log.target_id;
    return v_refill;
  end if;

  select * into v_refill from public.refill_requests where id = p_refill_id for update;
  if not found then raise exception 'REFILL_NOT_FOUND'; end if;
  if p_next_status not in ('ordered', 'shipped', 'delivered') then raise exception 'INVALID_REFILL_STATUS'; end if;
  if not (
    (v_refill.status = 'requested' and p_next_status = 'ordered') or
    (v_refill.status = 'ordered' and p_next_status = 'shipped') or
    (v_refill.status = 'shipped' and p_next_status = 'delivered')
  ) then raise exception 'INVALID_REFILL_TRANSITION'; end if;

  if p_next_status = 'shipped' and (
    nullif(trim(coalesce(p_carrier, '')), '') is null or
    nullif(trim(coalesce(p_tracking_number, '')), '') is null
  ) then raise exception 'SHIPMENT_TRACKING_REQUIRED'; end if;
  if p_tracking_url is not null and (
    length(p_tracking_url) > 500 or p_tracking_url !~ '^https://[^[:space:]]+$'
  ) then
    raise exception 'INVALID_TRACKING_URL';
  end if;

  update public.refill_requests
  set status = p_next_status,
      carrier = case when p_next_status = 'shipped' then trim(p_carrier) else carrier end,
      tracking_number = case when p_next_status = 'shipped' then trim(p_tracking_number) else tracking_number end,
      tracking_url = case when p_next_status = 'shipped' then p_tracking_url else tracking_url end,
      estimated_delivery = case when p_next_status = 'shipped' then p_estimated_delivery else estimated_delivery end,
      shipped_at = case when p_next_status = 'shipped' then now() else shipped_at end,
      delivered_at = case when p_next_status = 'delivered' then now() else delivered_at end
  where id = v_refill.id
  returning * into v_refill;

  update public.founder_review_tasks
  set status = case when p_next_status = 'delivered' then 'completed' else status end
  where user_id = v_refill.user_id and task_type = 'refill' and status = 'pending';

  insert into public.founder_operation_log (
    actor_user_id, operation, target_type, target_id, request_id, details
  ) values (
    p_actor_user_id,
    'refill_transitioned',
    'refill_request',
    v_refill.id,
    p_request_id,
    jsonb_build_object('member_id', v_refill.user_id, 'status', v_refill.status)
  );
  return v_refill;
end;
$$;

create or replace function public.founder_review_formula(
  p_actor_user_id uuid,
  p_product_id uuid,
  p_decision text,
  p_ingredients text[],
  p_key_actives text[],
  p_source_reference text,
  p_review_notes text,
  p_request_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_product public.products;
  v_review public.product_formula_reviews;
  v_existing_log public.founder_operation_log;
begin
  perform private.assert_active_founder(p_actor_user_id);
  if p_request_id is null then raise exception 'REQUEST_ID_REQUIRED'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text || ':' || p_request_id::text, 0)
  );

  select * into v_existing_log
  from public.founder_operation_log
  where actor_user_id = p_actor_user_id and request_id = p_request_id;
  if found then
    if v_existing_log.operation not in ('formula_verified', 'formula_rejected')
       or v_existing_log.target_type <> 'product' then
      raise exception 'REQUEST_CONFLICT';
    end if;
    return jsonb_build_object(
      'product_id', v_existing_log.target_id,
      'review_id', v_existing_log.details ->> 'review_id',
      'decision', v_existing_log.details ->> 'decision',
      'replayed', true
    );
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then raise exception 'PRODUCT_NOT_FOUND'; end if;
  if p_decision not in ('verified', 'rejected') then raise exception 'INVALID_FORMULA_DECISION'; end if;
  if nullif(trim(p_source_reference), '') is null or length(p_source_reference) > 500 then
    raise exception 'FORMULA_SOURCE_REQUIRED';
  end if;
  if p_decision = 'verified' and cardinality(coalesce(p_ingredients, '{}')) = 0 then
    raise exception 'VERIFIED_INGREDIENTS_REQUIRED';
  end if;
  if p_decision = 'rejected' and cardinality(coalesce(p_ingredients, '{}')) = 0 then
    raise exception 'FORMULA_INGREDIENTS_REQUIRED';
  end if;

  insert into public.product_formula_reviews (
    product_id, reviewer_user_id, ingredients, key_actives,
    source_reference, decision, review_notes
  ) values (
    p_product_id, p_actor_user_id, coalesce(p_ingredients, '{}'),
    coalesce(p_key_actives, '{}'), trim(p_source_reference), p_decision,
    nullif(trim(coalesce(p_review_notes, '')), '')
  ) returning * into v_review;

  if p_decision = 'verified' then
    update public.products
    set full_ingredients = p_ingredients,
        key_actives = coalesce(p_key_actives, '{}'),
        is_catalog_standard = true
    where id = p_product_id;
  end if;

  insert into public.founder_operation_log (
    actor_user_id, operation, target_type, target_id, request_id, details
  ) values (
    p_actor_user_id,
    case when p_decision = 'verified' then 'formula_verified' else 'formula_rejected' end,
    'product',
    p_product_id,
    p_request_id,
    jsonb_build_object('review_id', v_review.id, 'decision', p_decision)
  );
  return jsonb_build_object(
    'product_id', p_product_id,
    'review_id', v_review.id,
    'decision', p_decision,
    'replayed', false
  );
end;
$$;

create or replace function public.founder_add_member_note(
  p_actor_user_id uuid,
  p_user_id uuid,
  p_note_type text,
  p_body text,
  p_request_id uuid
)
returns public.founder_member_notes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_note public.founder_member_notes;
  v_existing_log public.founder_operation_log;
begin
  perform private.assert_active_founder(p_actor_user_id);
  if p_request_id is null then raise exception 'REQUEST_ID_REQUIRED'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text || ':' || p_request_id::text, 0)
  );

  select * into v_existing_log
  from public.founder_operation_log
  where actor_user_id = p_actor_user_id and request_id = p_request_id;
  if found then
    if v_existing_log.operation <> 'note_added' or v_existing_log.target_type <> 'member_note' then
      raise exception 'REQUEST_CONFLICT';
    end if;
    select * into v_note from public.founder_member_notes where id = v_existing_log.target_id;
    return v_note;
  end if;

  if not exists (select 1 from public.profiles where id = p_user_id) then raise exception 'MEMBER_NOT_FOUND'; end if;
  if p_note_type not in ('operations', 'routine_review', 'safety_follow_up', 'member_feedback') then
    raise exception 'INVALID_NOTE_TYPE';
  end if;
  if length(trim(coalesce(p_body, ''))) not between 1 and 4000 then raise exception 'INVALID_NOTE_BODY'; end if;

  insert into public.founder_member_notes (user_id, author_user_id, note_type, body)
  values (p_user_id, p_actor_user_id, p_note_type, trim(p_body))
  returning * into v_note;

  insert into public.founder_operation_log (
    actor_user_id, operation, target_type, target_id, request_id, details
  ) values (
    p_actor_user_id, 'note_added', 'member_note', v_note.id, p_request_id,
    jsonb_build_object('member_id', p_user_id, 'note_type', p_note_type)
  );
  return v_note;
end;
$$;

create or replace function public.founder_resolve_task(
  p_actor_user_id uuid,
  p_task_id uuid,
  p_resolution text,
  p_request_id uuid
)
returns public.founder_review_tasks
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task public.founder_review_tasks;
  v_existing_log public.founder_operation_log;
begin
  perform private.assert_active_founder(p_actor_user_id);
  if p_request_id is null then raise exception 'REQUEST_ID_REQUIRED'; end if;
  if p_resolution not in ('completed', 'dismissed') then raise exception 'INVALID_TASK_RESOLUTION'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text || ':' || p_request_id::text, 0)
  );

  select * into v_existing_log
  from public.founder_operation_log
  where actor_user_id = p_actor_user_id and request_id = p_request_id;
  if found then
    if v_existing_log.operation <> 'task_resolved' or v_existing_log.target_type <> 'founder_review_task' then
      raise exception 'REQUEST_CONFLICT';
    end if;
    select * into v_task from public.founder_review_tasks where id = v_existing_log.target_id;
    return v_task;
  end if;

  select * into v_task from public.founder_review_tasks where id = p_task_id for update;
  if not found then raise exception 'TASK_NOT_FOUND'; end if;
  if v_task.status <> 'pending' then raise exception 'TASK_ALREADY_RESOLVED'; end if;
  if v_task.task_type = 'product_identity' and v_task.product_resolution_case_id is not null then
    raise exception 'USE_PRODUCT_IDENTITY_RESOLVER';
  end if;

  update public.founder_review_tasks set status = p_resolution where id = p_task_id returning * into v_task;
  insert into public.founder_operation_log (
    actor_user_id, operation, target_type, target_id, request_id, details
  ) values (
    p_actor_user_id, 'task_resolved', 'founder_review_task', p_task_id, p_request_id,
    jsonb_build_object('member_id', v_task.user_id, 'resolution', p_resolution)
  );
  return v_task;
end;
$$;

revoke all on function public.founder_publish_routine(uuid, uuid, text, jsonb, text, uuid) from public, anon, authenticated;
revoke all on function public.founder_transition_refill(uuid, uuid, text, text, text, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.founder_review_formula(uuid, uuid, text, text[], text[], text, text, uuid) from public, anon, authenticated;
revoke all on function public.founder_add_member_note(uuid, uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.founder_resolve_task(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.founder_publish_routine(uuid, uuid, text, jsonb, text, uuid) to service_role;
grant execute on function public.founder_transition_refill(uuid, uuid, text, text, text, text, timestamptz, uuid) to service_role;
grant execute on function public.founder_review_formula(uuid, uuid, text, text[], text[], text, text, uuid) to service_role;
grant execute on function public.founder_add_member_note(uuid, uuid, text, text, uuid) to service_role;
grant execute on function public.founder_resolve_task(uuid, uuid, text, uuid) to service_role;

-- ============================================================================
-- 8. shelv__c0792 (MEDIUM): Guard non-array recommendations in public.concierge_write
-- ============================================================================
create or replace function public.concierge_write(
  p_client_id uuid,
  p_action text,
  p_expected_revision bigint,
  p_request_id uuid,
  p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_action in ('save_draft', 'publish') then
    perform concierge.access(p_client_id, case when p_action = 'publish' then 'publish' else 'edit' end, true);
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('concierge:request:' || auth.uid()::text || ':' || p_request_id::text, 0));
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('concierge:client:' || p_client_id::text, 0));
    if concierge.has_presentation(p_client_id) then perform concierge.fail('content_version_required'); end if;
    if p_action = 'save_draft' then
      if jsonb_typeof(p_payload) is distinct from 'object'
         or (p_payload ? 'recommendations' and jsonb_typeof(p_payload->'recommendations') is distinct from 'array') then
        perform concierge.fail('invalid_input');
      end if;
      -- Null current identity belongs only to the fully bound R2 addition contract.
      if p_payload ? 'recommendations'
         and exists(select 1 from jsonb_array_elements(p_payload->'recommendations') j(r) where r->'currentProductId' = 'null'::jsonb) then
        perform concierge.fail('invalid_input');
      end if;
    end if;
  end if;
  return concierge.r1_workflow_write(p_client_id, p_action, p_expected_revision, p_request_id, p_payload);
end $$;

revoke all on function public.concierge_write(uuid, text, bigint, uuid, jsonb) from public, anon, service_role;
grant execute on function public.concierge_write(uuid, text, bigint, uuid, jsonb) to authenticated;

commit;
