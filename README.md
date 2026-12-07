# CDC Sync Monitor

Full-stack Change-Data-Capture (CDC) database replication, observability, reconciliation, and failure-recovery platform.

## Architecture

- **Authoritative Source Database (`cdc_source`)**: Stores `products`, `customers`, `orders`, and the transactional `change_log` outbox table. Business mutations and `change_log` inserts commit in the same atomic transaction (`BEGIN IMMEDIATE ... COMMIT`).
- **Analytics Replica Database (`cdc_replica`)**: Isolated database storing replicated tables with tombstone deletion metadata (`is_deleted`, `deleted_at`, `version`), `processed_events` for duplicate protection, `replication_checkpoints`, `quarantined_events`, `schema_registry`, `reconciliation_reports`, and `benchmark_results`.
- **Background CDC Worker**: Polls `change_log` in `sequence_number` order, enforces the Schema Compatibility Gate, checks `processed_events` for duplicate `event_id`s, enforces monotonic `record_version` & tombstone protection against stale replays, applies mutations atomically, and commits durable checkpoints.
- **4-Level Reconciliation Engine**: Read-only verification across `cdc_source` and `cdc_replica` checking (1) record counts, (2) primary keys, (3) normalized business fields, and (4) deterministic SHA-256 checksums.

## Running Locally (Live Dual-DB Runtime)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Two isolated persistent SQLite databases (`./data/cdc_source.db` and `./data/cdc_replica.db`) are initialized and seeded automatically with 165 baseline records (100 products, 25 customers, 40 orders).

## Running with PostgreSQL & Docker Compose

1. Copy `.env.example` to `.env` and set `SOURCE_DB_PASSWORD` and `REPLICA_DB_PASSWORD`.
2. Start both isolated PostgreSQL 16 instances and FastAPI backend:

```bash
docker compose up --build -d
```

## Automated Acceptance Tests

Run all 10 CDC acceptance tests (`INSERT`, `UPDATE`, `DELETE` tombstone, duplicate replay, stale version replay, crash-before-ack recovery, disconnect/resume, 4-level reconciliation, 1,000-change benchmark, and schema compatibility gate):

```bash
npm test
```
