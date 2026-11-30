-- Merchant keys keep letters and digits only.
--
-- merchants.normalized_name used to keep spaces and drop punctuation, so the
-- same merchant got two keys depending on how the bank or Yappy wrote it:
-- "ACME.COM/BILL" -> acmecombill, "ACME.COM BILL" -> "acmecom bill";
-- "MC BURGERS" vs "MCBURGERS"; "SOL & LUNA CAFE" vs "SolLunaCafe".
-- get_or_create_merchant() matches on the key only, so each spelling became a
-- merchant of its own.
--
-- 1. Merchants that share a compact key are merged. The survivor is the one with
--    the most transactions (ties: the oldest id). It keeps its name and category;
--    if it has no category, it takes the category of the busiest merchant of the
--    group that has one.
-- 2. Every key is compacted. The STORED key is compacted, not recomputed from
--    name: a merchant renamed by hand keeps matching what its source sends.
-- 3. get_or_create_merchant() compacts the key it receives, so callers that
--    still send the old spaced key (older checkouts, ops/ backfills) land on the
--    same merchant as services/ingestor normalizeMerchantName().
-- 4. count_duplicate_merchants() groups by the same compact form.
--
-- Safe to run twice: with no duplicates left, steps 1 and 2 change nothing.
-- Runs as one transaction. Grants are kept by CREATE OR REPLACE.

BEGIN;

-- 1. Merge -------------------------------------------------------------------

CREATE TEMP TABLE merchant_merge ON COMMIT DROP AS
WITH k AS (
  SELECT
    m.id,
    regexp_replace(lower(m.normalized_name), '[^a-z0-9]', '', 'g') AS ck,
    (SELECT count(*) FROM public.transactions t WHERE t.merchant_id = m.id) AS n_txns
  FROM public.merchants m
),
ranked AS (
  SELECT
    k.*,
    row_number() OVER (PARTITION BY ck ORDER BY n_txns DESC, id) AS rn
  FROM k
)
SELECT l.id AS loser_id, s.id AS survivor_id, l.n_txns AS loser_txns
FROM ranked l
JOIN ranked s ON s.ck = l.ck AND s.rn = 1
WHERE l.rn > 1;

UPDATE public.merchants s
SET category_id = (
  SELECT m.category_id
  FROM merchant_merge mm
  JOIN public.merchants m ON m.id = mm.loser_id
  WHERE mm.survivor_id = s.id
    AND m.category_id IS NOT NULL
  ORDER BY mm.loser_txns DESC, m.id
  LIMIT 1
)
WHERE s.id IN (SELECT survivor_id FROM merchant_merge)
  AND s.category_id IS NULL
  AND NOT s.is_own_account;

UPDATE public.merchants s
SET first_seen_at = LEAST(s.first_seen_at, (
  SELECT min(m.first_seen_at)
  FROM merchant_merge mm
  JOIN public.merchants m ON m.id = mm.loser_id
  WHERE mm.survivor_id = s.id
))
WHERE s.id IN (SELECT survivor_id FROM merchant_merge);

-- update_merchant_stats() moves transaction_count and total_amount per row.
UPDATE public.transactions t
SET merchant_id = mm.survivor_id
FROM merchant_merge mm
WHERE t.merchant_id = mm.loser_id;

UPDATE public.manual_transactions t
SET merchant_id = mm.survivor_id
FROM merchant_merge mm
WHERE t.merchant_id = mm.loser_id;

DELETE FROM public.merchants
WHERE id IN (SELECT loser_id FROM merchant_merge);

-- 2. Re-key ------------------------------------------------------------------

UPDATE public.merchants
SET normalized_name = regexp_replace(lower(normalized_name), '[^a-z0-9]', '', 'g')
WHERE normalized_name !~ '^[a-z0-9]*$';

-- 3. get_or_create_merchant --------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_or_create_merchant(
  p_name            VARCHAR,
  p_normalized_name VARCHAR,
  p_category_id     BIGINT DEFAULT NULL
) RETURNS BIGINT
LANGUAGE plpgsql AS $$
DECLARE
  v_key VARCHAR := regexp_replace(lower(p_normalized_name), '[^a-z0-9]', '', 'g');
  v_id  BIGINT;
BEGIN
  INSERT INTO merchants (
    name, normalized_name, category_id,
    first_seen_at, transaction_count, total_amount,
    created_at, updated_at
  )
  VALUES (
    p_name, v_key, p_category_id,
    NOW(), 0, 0, NOW(), NOW()
  )
  ON CONFLICT (normalized_name)
    DO UPDATE SET updated_at = NOW()   -- touch only updated_at, keep every other field
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- 4. count_duplicate_merchants -----------------------------------------------

CREATE OR REPLACE FUNCTION public.count_duplicate_merchants()
RETURNS TABLE(duplicate_groups INTEGER, duplicate_records INTEGER)
LANGUAGE sql AS $$
  WITH renorm AS (
    SELECT
      regexp_replace(
        translate(lower(name),
          'áàäâãåéèëêíìïîóòöôúùüûñçý',
          'aaaaaaeeeeiiiioooouuuuncy'),
        '[^a-z0-9]', '', 'g') AS cn
    FROM merchants
  ),
  groups AS (
    SELECT cn, COUNT(*) AS cnt FROM renorm GROUP BY cn HAVING COUNT(*) > 1
  )
  SELECT
    COUNT(*)::INT                          AS duplicate_groups,
    COALESCE(SUM(cnt) - COUNT(*), 0)::INT  AS duplicate_records
  FROM groups;
$$;

-- Gap checks -----------------------------------------------------------------

DO $$
DECLARE
  n bigint;
BEGIN
  SELECT count(*) INTO n FROM public.merchants WHERE normalized_name !~ '^[a-z0-9]*$';
  IF n > 0 THEN
    RAISE EXCEPTION '% merchant keys are not compact', n;
  END IF;

  SELECT count(*) INTO n
  FROM public.merchants m
  WHERE m.transaction_count <> (SELECT count(*) FROM public.transactions t WHERE t.merchant_id = m.id);
  IF n > 0 THEN
    RAISE EXCEPTION '% merchants have a transaction_count that does not match their transactions', n;
  END IF;
END $$;

COMMIT;
