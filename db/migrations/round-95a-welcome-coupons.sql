-- round-95a-welcome-coupons.sql
-- Automatic 10% welcome coupon for every new online customer.
--
-- Owner decisions (2026-12-24): 10% off the whole order, valid 3 months,
-- online AND in store, no minimum, stacks with offers, ONE per phone number.
--
-- PART 1 - validate_coupon(): rebuilt from the LIVE body with two additions
--   (everything else byte-for-byte the same, same signature, same grants):
--   a) max_redemptions is now enforced (it existed but was never checked):
--      a coupon is 'used_up' once that many sales that are not cancelled
--      carry it in sale_discount_applications.
--   b) a coupon with scope_customer_id is PERSONAL: a logged-in CUSTOMER can
--      only use their own ('not_yours'); a visitor who is not logged in can't
--      use it at all. Staff (register / staff online orders) are not checked,
--      the cashier types the customer's code as usual.
--   Coupons without max_redemptions / scope_customer_id behave exactly as before.
--
-- PART 2 - create_welcome_coupon(): called by the NEW customer right after
--   sign-up (their own session). Makes a personal coupon BIENVENIDA-XXXXX
--   (campaign = 'welcome', max_redemptions = 1, 3 months), unless a welcome
--   coupon was ever given to the same phone number (last 10 digits). Returns
--   the code, or NULL when none is given. Calling it twice returns the same code.
--
-- PART 3 - get_my_welcome_coupon(): the logged-in customer's own welcome
--   coupon (code, valid until, used?) for the account page.

-- =========================================================================
-- PART 1
-- =========================================================================
CREATE OR REPLACE FUNCTION public.validate_coupon(p_code text, p_source_warehouse_id uuid, p_channel sale_source, p_base_cents integer, p_at timestamp with time zone DEFAULT now())
 RETURNS TABLE(rule_id uuid, name text, delta_percent numeric, delta_cents integer, discount_cents integer, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code text := lower(btrim(coalesce(p_code, '')));
  v_base integer := greatest(coalesce(p_base_cents, 0), 0);
  v_rule record;
  v_disc integer;
  v_used integer;
  v_caller_id uuid;
  v_caller_role text;
BEGIN
  IF v_code = '' THEN
    RETURN QUERY SELECT NULL::uuid, NULL::text, NULL::numeric, NULL::integer, 0, 'empty_code';
    RETURN;
  END IF;

  SELECT dr.id, dr.name, dr.delta_percent, dr.delta_cents,
         dr.max_redemptions, dr.scope_customer_id
    INTO v_rule
  FROM public.discount_rules dr
  WHERE dr.kind = 'coupon'::public.discount_rule_kind
    AND dr.is_active = true
    AND lower(dr.code) = v_code
    AND (dr.starts_at IS NULL OR dr.starts_at <= p_at)
    AND (dr.ends_at   IS NULL OR p_at <= dr.ends_at)
    AND (dr.scope_source_warehouse_id IS NULL
         OR dr.scope_source_warehouse_id = p_source_warehouse_id)
    AND (dr.scope_channel IS NULL OR dr.scope_channel = p_channel)
  ORDER BY
    ( (dr.scope_source_warehouse_id IS NOT NULL)::int
    + (dr.scope_channel IS NOT NULL)::int ) DESC,
    dr.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, NULL::text, NULL::numeric, NULL::integer, 0, 'invalid';
    RETURN;
  END IF;

  -- Round 95: personal coupon (scope_customer_id). Staff are not checked.
  IF v_rule.scope_customer_id IS NOT NULL THEN
    SELECT p.id, p.role::text INTO v_caller_id, v_caller_role
      FROM public.profiles p
     WHERE p.auth_user_id = auth.uid()
     LIMIT 1;
    IF v_caller_id IS NULL
       OR (v_caller_role = 'customer' AND v_caller_id <> v_rule.scope_customer_id) THEN
      RETURN QUERY SELECT NULL::uuid, NULL::text, NULL::numeric, NULL::integer, 0, 'not_yours';
      RETURN;
    END IF;
  END IF;

  -- Round 95: max_redemptions (sales that are not cancelled count as a use).
  IF v_rule.max_redemptions IS NOT NULL THEN
    SELECT count(DISTINCT sda.sale_id) INTO v_used
      FROM public.sale_discount_applications sda
      JOIN public.sales s ON s.id = sda.sale_id
     WHERE sda.discount_rule_id = v_rule.id
       AND s.status::text <> 'cancelled';
    IF v_used >= v_rule.max_redemptions THEN
      RETURN QUERY SELECT NULL::uuid, NULL::text, NULL::numeric, NULL::integer, 0, 'used_up';
      RETURN;
    END IF;
  END IF;

  IF v_rule.delta_percent IS NOT NULL THEN
    v_disc := floor(v_base * v_rule.delta_percent / 100.0)::int;
  ELSE
    v_disc := least(v_rule.delta_cents, v_base);
  END IF;
  IF v_disc < 0 THEN v_disc := 0; END IF;

  RETURN QUERY SELECT v_rule.id, v_rule.name, v_rule.delta_percent,
                      v_rule.delta_cents, v_disc, 'ok';
END;
$function$;

GRANT EXECUTE ON FUNCTION
  public.validate_coupon(text, uuid, public.sale_source, integer, timestamptz)
  TO authenticated, anon;

-- =========================================================================
-- PART 2
-- =========================================================================
CREATE OR REPLACE FUNCTION public.create_welcome_coupon()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_prof record;
  v_digits text;
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_try int := 0;
BEGIN
  SELECT p.id, p.full_name, p.phone, p.role::text AS role
    INTO v_prof
    FROM public.profiles p
   WHERE p.auth_user_id = auth.uid()
   LIMIT 1;
  IF v_prof.id IS NULL OR v_prof.role <> 'customer' THEN
    RETURN NULL;
  END IF;

  -- Already has one? Return it (safe to call twice).
  SELECT dr.code INTO v_code
    FROM public.discount_rules dr
   WHERE dr.campaign = 'welcome'
     AND dr.kind = 'coupon'::public.discount_rule_kind
     AND dr.scope_customer_id = v_prof.id
   ORDER BY dr.created_at DESC
   LIMIT 1;
  IF v_code IS NOT NULL THEN
    RETURN v_code;
  END IF;

  -- One welcome coupon per phone number (last 10 digits), ever.
  v_digits := right(regexp_replace(coalesce(v_prof.phone, ''), '\D', '', 'g'), 10);
  IF v_digits <> '' AND EXISTS (
       SELECT 1
         FROM public.discount_rules dr
         JOIN public.profiles p ON p.id = dr.scope_customer_id
        WHERE dr.campaign = 'welcome'
          AND dr.kind = 'coupon'::public.discount_rule_kind
          AND right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = v_digits) THEN
    RETURN NULL;
  END IF;

  LOOP
    v_try := v_try + 1;
    v_code := 'BIENVENIDA-' || (
      SELECT string_agg(substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1), '')
        FROM generate_series(1, 5));
    BEGIN
      INSERT INTO public.discount_rules (
        kind, name, code, delta_percent, starts_at, ends_at,
        scope_customer_id, max_redemptions, campaign, is_active, priority
      ) VALUES (
        'coupon'::public.discount_rule_kind,
        'Bienvenida 10% — ' || coalesce(v_prof.full_name, ''),
        v_code, 10, now(), now() + interval '3 months',
        v_prof.id, 1, 'welcome', true, 0
      );
      RETURN v_code;
    EXCEPTION WHEN unique_violation THEN
      IF v_try >= 5 THEN RAISE; END IF;
    END;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_welcome_coupon() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_welcome_coupon() TO authenticated;

-- =========================================================================
-- PART 3
-- =========================================================================
CREATE OR REPLACE FUNCTION public.get_my_welcome_coupon()
 RETURNS TABLE(code text, ends_at timestamptz, used boolean, expired boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT dr.code,
         dr.ends_at,
         EXISTS (
           SELECT 1 FROM public.sale_discount_applications sda
             JOIN public.sales s ON s.id = sda.sale_id
            WHERE sda.discount_rule_id = dr.id AND s.status::text <> 'cancelled') AS used,
         (dr.ends_at IS NOT NULL AND dr.ends_at < now()) AS expired
    FROM public.discount_rules dr
    JOIN public.profiles p ON p.id = dr.scope_customer_id
   WHERE p.auth_user_id = auth.uid()
     AND dr.campaign = 'welcome'
     AND dr.kind = 'coupon'::public.discount_rule_kind
   ORDER BY dr.created_at DESC
   LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.get_my_welcome_coupon() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_my_welcome_coupon() TO authenticated;
