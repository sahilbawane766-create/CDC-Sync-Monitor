import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface DualDbOptions {
  sourcePath: string;
  replicaPath: string;
}

export class DualDatabaseManager {
  public readonly sourceDb: DatabaseSync;
  public readonly replicaDb: DatabaseSync;
  public readonly sourcePath: string;
  public readonly replicaPath: string;

  constructor(options: DualDbOptions) {
    this.sourcePath = path.resolve(options.sourcePath);
    this.replicaPath = path.resolve(options.replicaPath);

    fs.mkdirSync(path.dirname(this.sourcePath), { recursive: true });
    fs.mkdirSync(path.dirname(this.replicaPath), { recursive: true });

    this.sourceDb = new DatabaseSync(this.sourcePath);
    this.replicaDb = new DatabaseSync(this.replicaPath);

    this.sourceDb.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
    this.replicaDb.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');

    this.initializeSchemas();
  }

  private initializeSchemas(): void {
    // 1. Source Database Schema (cdc_source)
    this.sourceDb.exec(`
      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        price REAL NOT NULL,
        quantity INTEGER NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        tier TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        total_amount REAL NOT NULL,
        status TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS change_log (
        sequence_number INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        transaction_id TEXT NOT NULL,
        table_name TEXT NOT NULL,
        record_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
        before_data TEXT,
        after_data TEXT,
        record_version INTEGER NOT NULL,
        schema_version TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_change_log_seq ON change_log(sequence_number);
      CREATE INDEX IF NOT EXISTS idx_change_log_table_record ON change_log(table_name, record_id);
      CREATE INDEX IF NOT EXISTS idx_products_deleted ON products(deleted_at);
      CREATE INDEX IF NOT EXISTS idx_customers_deleted ON customers(deleted_at);
      CREATE INDEX IF NOT EXISTS idx_orders_deleted ON orders(deleted_at);
    `);

    // 2. Replica Database Schema (cdc_replica)
    this.replicaDb.exec(`
      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        price REAL NOT NULL,
        quantity INTEGER NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        is_deleted INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        tier TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        is_deleted INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        total_amount REAL NOT NULL,
        status TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        is_deleted INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS processed_events (
        event_id TEXT PRIMARY KEY,
        sequence_number INTEGER NOT NULL,
        table_name TEXT NOT NULL,
        record_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        record_version INTEGER NOT NULL,
        schema_version TEXT NOT NULL,
        status TEXT NOT NULL,
        latency_ms REAL NOT NULL,
        processed_at TEXT NOT NULL,
        error_message TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_processed_events_seq ON processed_events(sequence_number DESC);

      CREATE TABLE IF NOT EXISTS replication_checkpoints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        checkpoint_name TEXT NOT NULL,
        last_sequence_number INTEGER NOT NULL,
        last_event_id TEXT,
        last_processed_at TEXT NOT NULL,
        events_in_batch INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS replication_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reconciliation_reports (
        report_id TEXT PRIMARY KEY,
        level_checked INTEGER NOT NULL,
        total_source_records INTEGER NOT NULL,
        total_replica_records INTEGER NOT NULL,
        missing_records INTEGER NOT NULL,
        extra_records INTEGER NOT NULL,
        mismatched_records INTEGER NOT NULL,
        matching_records INTEGER NOT NULL,
        overall_status TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS quarantined_events (
        event_id TEXT PRIMARY KEY,
        sequence_number INTEGER NOT NULL,
        table_name TEXT NOT NULL,
        record_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        reason TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schema_registry (
        version TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        description TEXT NOT NULL,
        compatible_with TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS activity_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        severity TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS metrics_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recorded_at TEXT NOT NULL,
        lag_ms REAL NOT NULL,
        events_per_min REAL NOT NULL,
        pending_events INTEGER NOT NULL,
        error_count INTEGER NOT NULL,
        source_records INTEGER NOT NULL,
        replica_records INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS benchmark_results (
        id TEXT PRIMARY KEY,
        total_changes INTEGER NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL,
        duration_ms REAL NOT NULL,
        events_per_sec REAL NOT NULL,
        avg_latency_ms REAL NOT NULL,
        max_latency_ms REAL NOT NULL,
        catchup_time_ms REAL NOT NULL,
        key_mismatches INTEGER NOT NULL,
        status TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rbac_users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('Viewer', 'Operator', 'Admin')),
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rbac_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rbac_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_email TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        resource TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('ALLOWED', 'DENIED', 'INFO')),
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    this.ensureSchemaRegistrySeed();
  }

  private ensureSchemaRegistrySeed(): void {
    const countRow = this.replicaDb.prepare('SELECT COUNT(*) as cnt FROM schema_registry').get() as { cnt: number };
    if (countRow.cnt === 0) {
      const now = new Date().toISOString();
      const insertSchema = this.replicaDb.prepare(
        'INSERT INTO schema_registry (version, status, description, compatible_with, applied_at) VALUES (?, ?, ?, ?, ?)'
      );
      insertSchema.run(
        '1.0.0',
        'ACTIVE',
        'Initial baseline CDC contract for products, customers, and orders with version + deleted_at tombstones.',
        '1.0.0',
        now
      );
      insertSchema.run(
        '1.1.0',
        'COMPATIBLE',
        'Additive nullable metadata fields supported via backward-compatible projection.',
        '1.0.0,1.1.0',
        now
      );
    }

    const ckptRow = this.replicaDb.prepare('SELECT COUNT(*) as cnt FROM replication_checkpoints').get() as { cnt: number };
    if (ckptRow.cnt === 0) {
      this.replicaDb
        .prepare(
          'INSERT INTO replication_checkpoints (checkpoint_name, last_sequence_number, last_event_id, last_processed_at, events_in_batch, status) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run('primary_cdc_stream', 0, null, new Date().toISOString(), 0, 'INITIALIZED');
    }

    const metaRow = this.replicaDb.prepare("SELECT value FROM replication_metadata WHERE key = 'source_schema_version'").get();
    if (!metaRow) {
      const now = new Date().toISOString();
      const upsertMeta = this.replicaDb.prepare(
        'INSERT OR REPLACE INTO replication_metadata (key, value, updated_at) VALUES (?, ?, ?)'
      );
      upsertMeta.run('source_schema_version', '1.0.0', now);
      upsertMeta.run('replica_schema_version', '1.0.0', now);
      upsertMeta.run('environment', 'local-dual-db', now);
    }
  }

  public seedInitialDatasetIfEmpty(): void {
    const existing = this.sourceDb.prepare('SELECT COUNT(*) as cnt FROM products').get() as { cnt: number };
    if (existing.cnt > 0) return;

    const categories = ['Compute', 'Storage', 'Networking', 'Security', 'Observability'];
    const tiers = ['Enterprise', 'Growth', 'Starter'];
    const orderStatuses = ['CONFIRMED', 'SHIPPED', 'DELIVERED', 'PROCESSING'];
    const baseTime = Date.now() - 1000 * 60 * 30;

    this.sourceDb.exec('BEGIN IMMEDIATE');
    this.replicaDb.exec('BEGIN IMMEDIATE');
    try {
      const insertSrcProduct = this.sourceDb.prepare(
        'INSERT INTO products (id, name, category, price, quantity, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, 1, ?, NULL)'
      );
      const insertRepProduct = this.replicaDb.prepare(
        'INSERT INTO products (id, name, category, price, quantity, version, updated_at, deleted_at, is_deleted) VALUES (?, ?, ?, ?, ?, 1, ?, NULL, 0)'
      );

      const insertSrcCustomer = this.sourceDb.prepare(
        'INSERT INTO customers (id, name, email, tier, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, 1, ?, NULL)'
      );
      const insertRepCustomer = this.replicaDb.prepare(
        'INSERT INTO customers (id, name, email, tier, version, updated_at, deleted_at, is_deleted) VALUES (?, ?, ?, ?, 1, ?, NULL, 0)'
      );

      const insertSrcOrder = this.sourceDb.prepare(
        'INSERT INTO orders (id, customer_id, product_id, quantity, total_amount, status, version, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL)'
      );
      const insertRepOrder = this.replicaDb.prepare(
        'INSERT INTO orders (id, customer_id, product_id, quantity, total_amount, status, version, updated_at, deleted_at, is_deleted) VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL, 0)'
      );

      const insertChangeLog = this.sourceDb.prepare(
        `INSERT INTO change_log (event_id, transaction_id, table_name, record_id, operation, before_data, after_data, record_version, schema_version, created_at)
         VALUES (?, ?, ?, ?, 'INSERT', NULL, ?, 1, '1.0.0', ?)`
      );
      const insertProcessed = this.replicaDb.prepare(
        `INSERT INTO processed_events (event_id, sequence_number, table_name, record_id, operation, record_version, schema_version, status, latency_ms, processed_at, error_message)
         VALUES (?, ?, ?, ?, 'INSERT', 1, '1.0.0', 'APPLIED', ?, ?, NULL)`
      );

      let seq = 0;
      let lastEventId = '';
      let lastTimestamp = new Date().toISOString();

      // Seed 100 products
      for (let i = 1; i <= 100; i++) {
        seq++;
        const id = `prd_${String(i).padStart(4, '0')}`;
        const category = categories[(i - 1) % categories.length];
        const name = `${category} Node Unit ${String(i).padStart(3, '0')}`;
        const price = Number((49.99 + ((i * 17) % 450)).toFixed(2));
        const quantity = 10 + ((i * 7) % 140);
        const ts = new Date(baseTime + seq * 8500).toISOString();
        const eventId = crypto.randomUUID();
        const txId = `tx_seed_${String(seq).padStart(4, '0')}`;
        const afterData = { id, name, category, price, quantity, version: 1, updated_at: ts, deleted_at: null };

        insertSrcProduct.run(id, name, category, price, quantity, ts);
        insertRepProduct.run(id, name, category, price, quantity, ts);
        insertChangeLog.run(eventId, txId, 'products', id, JSON.stringify(afterData), ts);
        const latency = Number((4.2 + ((i * 3) % 11) * 0.8).toFixed(2));
        insertProcessed.run(eventId, seq, 'products', id, latency, new Date(Date.parse(ts) + latency).toISOString());
        lastEventId = eventId;
        lastTimestamp = ts;
      }

      // Seed 25 customers
      for (let i = 1; i <= 25; i++) {
        seq++;
        const id = `cus_${String(i).padStart(4, '0')}`;
        const name = `Apex Partner ${String(i).padStart(2, '0')}`;
        const email = `ops${i}@partner-${i}.example.com`;
        const tier = tiers[(i - 1) % tiers.length];
        const ts = new Date(baseTime + seq * 8500).toISOString();
        const eventId = crypto.randomUUID();
        const txId = `tx_seed_${String(seq).padStart(4, '0')}`;
        const afterData = { id, name, email, tier, version: 1, updated_at: ts, deleted_at: null };

        insertSrcCustomer.run(id, name, email, tier, ts);
        insertRepCustomer.run(id, name, email, tier, ts);
        insertChangeLog.run(eventId, txId, 'customers', id, JSON.stringify(afterData), ts);
        const latency = Number((3.8 + ((i * 5) % 9) * 0.7).toFixed(2));
        insertProcessed.run(eventId, seq, 'customers', id, latency, new Date(Date.parse(ts) + latency).toISOString());
        lastEventId = eventId;
        lastTimestamp = ts;
      }

      // Seed 40 orders
      for (let i = 1; i <= 40; i++) {
        seq++;
        const id = `ord_${String(i).padStart(4, '0')}`;
        const customerId = `cus_${String(((i - 1) % 25) + 1).padStart(4, '0')}`;
        const productId = `prd_${String(((i - 1) % 100) + 1).padStart(4, '0')}`;
        const quantity = 1 + (i % 6);
        const totalAmount = Number((quantity * (49.99 + ((i * 17) % 450))).toFixed(2));
        const status = orderStatuses[(i - 1) % orderStatuses.length];
        const ts = new Date(baseTime + seq * 8500).toISOString();
        const eventId = crypto.randomUUID();
        const txId = `tx_seed_${String(seq).padStart(4, '0')}`;
        const afterData = {
          id,
          customer_id: customerId,
          product_id: productId,
          quantity,
          total_amount: totalAmount,
          status,
          version: 1,
          updated_at: ts,
          deleted_at: null,
        };

        insertSrcOrder.run(id, customerId, productId, quantity, totalAmount, status, ts);
        insertRepOrder.run(id, customerId, productId, quantity, totalAmount, status, ts);
        insertChangeLog.run(eventId, txId, 'orders', id, JSON.stringify(afterData), ts);
        const latency = Number((4.5 + ((i * 4) % 10) * 0.6).toFixed(2));
        insertProcessed.run(eventId, seq, 'orders', id, latency, new Date(Date.parse(ts) + latency).toISOString());
        lastEventId = eventId;
        lastTimestamp = ts;
      }

      // Advance checkpoint to seeded sequence
      this.replicaDb
        .prepare(
          'INSERT INTO replication_checkpoints (checkpoint_name, last_sequence_number, last_event_id, last_processed_at, events_in_batch, status) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run('primary_cdc_stream', seq, lastEventId, lastTimestamp, seq, 'COMMITTED');

      // Seed initial metrics snapshots (last 12 intervals) for real historical charts
      const insertMetric = this.replicaDb.prepare(
        'INSERT INTO metrics_snapshots (recorded_at, lag_ms, events_per_min, pending_events, error_count, source_records, replica_records) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (let m = 11; m >= 0; m--) {
        const snapTs = new Date(Date.now() - m * 60_000).toISOString();
        const lag = Number((6.5 + (m % 4) * 1.9).toFixed(2));
        const epm = m === 0 ? 14 : 10 + (m % 5) * 3;
        insertMetric.run(snapTs, lag, epm, 0, 0, 165, 165);
      }

      this.replicaDb
        .prepare('INSERT INTO activity_log (event_type, title, detail, severity, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(
          'CHECKPOINT_ADVANCED',
          'Initial baseline synchronized',
          'Seeded 100 products, 25 customers, and 40 orders; checkpoint committed at sequence #' + seq + '.',
          'success',
          lastTimestamp
        );

      this.sourceDb.exec('COMMIT');
      this.replicaDb.exec('COMMIT');
    } catch (err) {
      this.sourceDb.exec('ROLLBACK');
      this.replicaDb.exec('ROLLBACK');
      throw err;
    }
  }

  public resetAndReseed(): void {
    this.sourceDb.exec(`
      DELETE FROM change_log;
      DELETE FROM sqlite_sequence WHERE name = 'change_log';
      DELETE FROM orders;
      DELETE FROM customers;
      DELETE FROM products;
    `);
    this.replicaDb.exec(`
      DELETE FROM orders;
      DELETE FROM customers;
      DELETE FROM products;
      DELETE FROM processed_events;
      DELETE FROM replication_checkpoints;
      DELETE FROM sqlite_sequence WHERE name = 'replication_checkpoints';
      DELETE FROM reconciliation_reports;
      DELETE FROM quarantined_events;
      DELETE FROM activity_log;
      DELETE FROM metrics_snapshots;
      DELETE FROM benchmark_results;
    `);
    this.ensureSchemaRegistrySeed();
    this.seedInitialDatasetIfEmpty();
  }

  public close(): void {
    this.sourceDb.close();
    this.replicaDb.close();
  }
}
