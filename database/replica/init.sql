-- Read-Only Analytics Replica Database (cdc_replica)

CREATE TABLE IF NOT EXISTS products (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  category VARCHAR(128) NOT NULL,
  price NUMERIC(12, 2) NOT NULL,
  quantity INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS customers (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  tier VARCHAR(64) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS orders (
  id VARCHAR(64) PRIMARY KEY,
  customer_id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  quantity INTEGER NOT NULL,
  total_amount NUMERIC(12, 2) NOT NULL,
  status VARCHAR(64) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS processed_events (
  event_id UUID PRIMARY KEY,
  sequence_number BIGINT NOT NULL,
  table_name VARCHAR(64) NOT NULL,
  record_id VARCHAR(64) NOT NULL,
  operation VARCHAR(16) NOT NULL,
  record_version INTEGER NOT NULL,
  schema_version VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL,
  latency_ms DOUBLE PRECISION NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS replication_checkpoints (
  id BIGSERIAL PRIMARY KEY,
  checkpoint_name VARCHAR(128) NOT NULL,
  last_sequence_number BIGINT NOT NULL,
  last_event_id UUID,
  last_processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  events_in_batch INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL
);

CREATE TABLE IF NOT EXISTS replication_metadata (
  key VARCHAR(128) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reconciliation_reports (
  report_id VARCHAR(64) PRIMARY KEY,
  level_checked INTEGER NOT NULL,
  total_source_records INTEGER NOT NULL,
  total_replica_records INTEGER NOT NULL,
  missing_records INTEGER NOT NULL,
  extra_records INTEGER NOT NULL,
  mismatched_records INTEGER NOT NULL,
  matching_records INTEGER NOT NULL,
  overall_status VARCHAR(32) NOT NULL,
  details_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
