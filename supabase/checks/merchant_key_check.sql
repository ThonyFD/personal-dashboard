-- Merchant compact key check. NOT a migration: run by hand in the Supabase SQL editor
-- (or `supabase db query --linked -f`) after 20261130000001_merchant_compact_key.sql.
--
-- Uses a throwaway merchant inside one DO block that always ends with an exception,
-- so everything is rolled back. Results are in the error message:
-- "MERCHANT KEY CHECK RESULTS: name=t ..." Every check must say true.

DO $$
DECLARE
  a bigint;
  b bigint;
  c bigint;
  k text;
  n bigint;
  results text := '';
BEGIN
  -- New-style key, old spaced key and a punctuated spelling reach one merchant.
  a := public.get_or_create_merchant('ZZ KEY CHECK', 'zzkeycheck');
  b := public.get_or_create_merchant('ZZ KEY CHECK', 'zz key check');
  c := public.get_or_create_merchant('ZZ.KEY-CHECK', 'ZZ.KEY-CHECK');
  results := results || format(' spellings_share_merchant=%s', a = b AND b = c);

  SELECT normalized_name INTO k FROM public.merchants WHERE id = a;
  results := results || format(' key_is_compact=%s', k = 'zzkeycheck');

  SELECT count(*) INTO n FROM public.merchants WHERE normalized_name !~ '^[a-z0-9]*$';
  results := results || format(' all_keys_compact=%s', n = 0);

  SELECT duplicate_groups INTO n FROM public.count_duplicate_merchants();
  results := results || format(' no_duplicate_groups=%s', n = 0);

  RAISE EXCEPTION 'MERCHANT KEY CHECK RESULTS:%', results;
END $$;
