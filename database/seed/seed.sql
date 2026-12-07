-- Seed fictional baseline records + transactional change_log entries into cdc_source

BEGIN;

INSERT INTO products (id, name, category, price, quantity, version)
SELECT
  'prd_' || LPAD(g::TEXT, 4, '0'),
  (ARRAY['Compute', 'Storage', 'Networking', 'Security', 'Observability'])[1 + ((g - 1) % 5)] || ' Node Unit ' || LPAD(g::TEXT, 3, '0'),
  (ARRAY['Compute', 'Storage', 'Networking', 'Security', 'Observability'])[1 + ((g - 1) % 5)],
  ROUND((49.99 + ((g * 17) % 450))::NUMERIC, 2),
  10 + ((g * 7) % 140),
  1
FROM generate_series(1, 20) AS g
ON CONFLICT (id) DO NOTHING;

INSERT INTO change_log (event_id, transaction_id, table_name, record_id, operation, before_data, after_data, record_version, schema_version)
SELECT
  gen_random_uuid(),
  'tx_pg_seed_' || p.id,
  'products',
  p.id,
  'INSERT',
  NULL,
  to_jsonb(p),
  p.version,
  '1.0.0'
FROM products p;

COMMIT;
