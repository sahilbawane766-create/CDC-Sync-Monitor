import express from 'express';
import type { DualDatabaseManager } from '../db/dualDb';
import type { SourceMutationService } from '../cdc/sourceMutations';
import type { CdcReplicationWorker } from '../cdc/worker';
import type { ReconciliationEngine } from '../cdc/reconciliation';
import type { BenchmarkRunner } from '../cdc/benchmark';
import type { CdcTableName } from '../cdc/types';
import {
  ROLE_PERMISSIONS,
  type AuthenticatedRequest,
  type RbacRole,
  type RbacService,
} from '../auth/rbac';

export interface CdcRouterDeps {
  db: DualDatabaseManager;
  mutations: SourceMutationService;
  worker: CdcReplicationWorker;
  reconciliation: ReconciliationEngine;
  benchmark: BenchmarkRunner;
  rbac: RbacService;
}

const ALLOWED_TABLES = new Set<CdcTableName>(['products', 'customers', 'orders']);

export function createCdcRouter(deps: CdcRouterDeps): express.Router {
  const router = express.Router();
  const { db, mutations, worker, reconciliation, benchmark, rbac } = deps;

  router.use(rbac.attachAuthMiddleware);

  // 0. RBAC Authentication & Role Management Endpoints
  router.get('/rbac/session', (req: AuthenticatedRequest, res) => {
    res.json({
      bootstrapRequired: rbac.isBootstrapRequired(),
      auth: req.auth,
      roleMatrix: ROLE_PERMISSIONS,
    });
  });

  router.post('/rbac/bootstrap', (req, res) => {
    const { email, displayName, password } = req.body ?? {};
    try {
      const result = rbac.bootstrapAdmin({
        email: String(email ?? ''),
        displayName: String(displayName ?? 'Infrastructure Admin'),
        password: String(password ?? ''),
      });
      res.status(201).json({
        user: result.user,
        token: result.token,
        permissions: ROLE_PERMISSIONS.Admin,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bootstrap failed';
      if (msg === 'BOOTSTRAP_LOCKED') {
        res.status(409).json({ error: 'Admin account already exists. Please sign in.' });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });

  router.post('/rbac/login', (req, res) => {
    const { email, password } = req.body ?? {};
    const result = rbac.login(String(email ?? ''), String(password ?? ''));
    if (!result) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    res.json({
      user: result.user,
      token: result.token,
      permissions: ROLE_PERMISSIONS[result.user.role],
    });
  });

  router.post('/rbac/logout', (req, res) => {
    const authHeader = req.header('Authorization');
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : null;
    rbac.logout(token);
    res.json({ ok: true });
  });

  router.get('/rbac/users', rbac.requirePermission('rbac:manage'), (_req, res) => {
    res.json({ users: rbac.listUsers() });
  });

  router.post('/rbac/users', rbac.requirePermission('rbac:manage'), (req: AuthenticatedRequest, res) => {
    const { email, displayName, role, password } = req.body ?? {};
    try {
      const user = rbac.createUser({
        email: String(email ?? ''),
        displayName: String(displayName ?? ''),
        role: role as RbacRole,
        password: String(password ?? ''),
        actor: req.auth!,
      });
      res.status(201).json({ user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create user' });
    }
  });

  router.patch('/rbac/users/:id/role', rbac.requirePermission('rbac:manage'), (req: AuthenticatedRequest, res) => {
    try {
      const user = rbac.updateUserRole(req.params.id, req.body?.role as RbacRole, req.auth!);
      res.json({ user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update role' });
    }
  });

  router.delete('/rbac/users/:id', rbac.requirePermission('rbac:manage'), (req: AuthenticatedRequest, res) => {
    try {
      rbac.deleteUser(req.params.id, req.auth!);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete user' });
    }
  });

  router.get('/rbac/audit', rbac.requirePermission('rbac:manage'), (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));
    res.json({ entries: rbac.listAuditLog(limit) });
  });

  // SSE Stream for live monitoring updates
  router.get('/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    send('state', worker.getRuntimeState());
    const unsubscribe = worker.subscribe((event, payload) => {
      send(event, payload);
    });

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // 1. Dashboard Endpoints
  router.get('/dashboard/overview', (_req, res) => {
    const state = worker.getRuntimeState();
    const srcProducts = (db.sourceDb.prepare('SELECT COUNT(*) as cnt FROM products WHERE deleted_at IS NULL').get() as { cnt: number }).cnt;
    const srcCustomers = (db.sourceDb.prepare('SELECT COUNT(*) as cnt FROM customers WHERE deleted_at IS NULL').get() as { cnt: number }).cnt;
    const srcOrders = (db.sourceDb.prepare('SELECT COUNT(*) as cnt FROM orders WHERE deleted_at IS NULL').get() as { cnt: number }).cnt;

    const repProducts = (db.replicaDb.prepare('SELECT COUNT(*) as cnt FROM products WHERE is_deleted = 0').get() as { cnt: number }).cnt;
    const repCustomers = (db.replicaDb.prepare('SELECT COUNT(*) as cnt FROM customers WHERE is_deleted = 0').get() as { cnt: number }).cnt;
    const repOrders = (db.replicaDb.prepare('SELECT COUNT(*) as cnt FROM orders WHERE is_deleted = 0').get() as { cnt: number }).cnt;

    const totalEvents = (db.sourceDb.prepare('SELECT COUNT(*) as cnt FROM change_log').get() as { cnt: number }).cnt;
    const latestReport = reconciliation.listReports(1)[0] ?? null;

    res.json({
      replicationStatus: state.health,
      sourceRecords: srcProducts + srcCustomers + srcOrders,
      replicaRecords: repProducts + repCustomers + repOrders,
      pendingEvents: state.pendingCount,
      replicationLagMs: state.avgLatencyMs,
      checkpointPosition: state.currentCheckpointSeq,
      totalSourceEvents: totalEvents,
      totalProcessedEvents: state.totalProcessed,
      quarantinedCount: state.quarantinedCount,
      lastSyncAt: state.lastSyncAt,
      sourceConnected: state.sourceConnected,
      replicaConnected: state.replicaConnected,
      paused: state.paused,
      latestReconciliation: latestReport,
      tableComparison: [
        { table: 'products', source: srcProducts, replica: repProducts },
        { table: 'customers', source: srcCustomers, replica: repCustomers },
        { table: 'orders', source: srcOrders, replica: repOrders },
      ],
    });
  });

  router.get('/dashboard/metrics', (_req, res) => {
    const snapshots = db.replicaDb
      .prepare('SELECT * FROM metrics_snapshots ORDER BY id DESC LIMIT 40')
      .all()
      .reverse();

    const opRows = db.sourceDb
      .prepare('SELECT operation, COUNT(*) as count FROM change_log GROUP BY operation')
      .all() as Array<{ operation: string; count: number }>;

    const tableRows = db.sourceDb
      .prepare('SELECT table_name, COUNT(*) as count FROM change_log GROUP BY table_name')
      .all() as Array<{ table_name: string; count: number }>;

    const statusRows = db.replicaDb
      .prepare('SELECT status, COUNT(*) as count FROM processed_events GROUP BY status')
      .all() as Array<{ status: string; count: number }>;

    res.json({
      timeseries: snapshots,
      operationDistribution: opRows,
      tableDistribution: tableRows,
      processingOutcomes: statusRows,
    });
  });

  router.get('/dashboard/activity', (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const items = db.replicaDb
      .prepare('SELECT * FROM activity_log ORDER BY id DESC LIMIT ?')
      .all(limit);
    res.json({ items });
  });

  // 2. Replication Monitor Endpoints
  router.get('/replication/status', (_req, res) => {
    const state = worker.getRuntimeState();
    const latestSourceEvent = db.sourceDb
      .prepare('SELECT sequence_number, event_id, table_name, record_id, operation, record_version, schema_version, created_at FROM change_log ORDER BY sequence_number DESC LIMIT 1')
      .get() ?? null;
    const latestProcessedEvent = db.replicaDb
      .prepare('SELECT * FROM processed_events ORDER BY sequence_number DESC LIMIT 1')
      .get() ?? null;
    const checkpoint = worker.getLatestCheckpoint();

    res.json({
      ...state,
      latestSourceEvent,
      latestProcessedEvent,
      checkpoint,
    });
  });

  router.get('/replication/metrics', (_req, res) => {
    const state = worker.getRuntimeState();
    const recentLatencies = db.replicaDb
      .prepare('SELECT sequence_number, latency_ms, processed_at, status FROM processed_events ORDER BY sequence_number DESC LIMIT 30')
      .all()
      .reverse();
    res.json({
      avgLatencyMs: state.avgLatencyMs,
      maxLatencyMs: state.maxLatencyMs,
      totalProcessed: state.totalProcessed,
      pendingCount: state.pendingCount,
      retryCount: state.retryCount,
      failureCount: state.failureCount,
      recentLatencies,
    });
  });

  router.post('/replication/pause', rbac.requirePermission('replication:control'), (_req, res) => {
    res.json(worker.pause());
  });

  router.post('/replication/resume', rbac.requirePermission('replication:control'), async (_req, res) => {
    const state = await worker.resume();
    res.json(state);
  });

  // 3. Source & Replica Data Explorer + Transactional Mutations
  router.get('/source/records', (req, res) => {
    const table = String(req.query.table || 'products') as CdcTableName;
    if (!ALLOWED_TABLES.has(table)) {
      res.status(400).json({ error: 'Invalid table name' });
      return;
    }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const rows = db.sourceDb
      .prepare(`SELECT * FROM ${table} WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?`)
      .all(limit);
    res.json({ table, rows });
  });

  router.get('/replica/records', (req, res) => {
    const table = String(req.query.table || 'products') as CdcTableName;
    if (!ALLOWED_TABLES.has(table)) {
      res.status(400).json({ error: 'Invalid table name' });
      return;
    }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const includeTombstones = req.query.includeTombstones === 'true';
    const sql = includeTombstones
      ? `SELECT * FROM ${table} ORDER BY updated_at DESC LIMIT ?`
      : `SELECT * FROM ${table} WHERE is_deleted = 0 ORDER BY updated_at DESC LIMIT ?`;
    const rows = db.replicaDb.prepare(sql).all(limit);
    res.json({ table, rows });
  });

  router.post('/source/products', rbac.requirePermission('source:write'), async (req, res) => {
    const { name, category, price, quantity, id } = req.body ?? {};
    if (!name || typeof name !== 'string' || !category || typeof category !== 'string') {
      res.status(400).json({ error: 'Valid product name and category are required.' });
      return;
    }
    if (!Number.isFinite(Number(price)) || Number(price) < 0 || !Number.isFinite(Number(quantity)) || Number(quantity) < 0) {
      res.status(400).json({ error: 'Price and quantity must be non-negative numbers.' });
      return;
    }
    try {
      const result = mutations.insertProduct({ id, name, category, price: Number(price), quantity: Number(quantity) });
      await worker.pollOnce();
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to insert product' });
    }
  });

  router.put('/source/products/:id', rbac.requirePermission('source:write'), async (req, res) => {
    try {
      const result = mutations.updateProduct(req.params.id, req.body ?? {});
      await worker.pollOnce();
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to update product' });
    }
  });

  router.delete('/source/products/:id', rbac.requirePermission('source:write'), async (req, res) => {
    try {
      const result = mutations.deleteProduct(req.params.id);
      await worker.pollOnce();
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to delete product' });
    }
  });

  router.post('/source/customers', rbac.requirePermission('source:write'), async (req, res) => {
    const { name, email, tier, id } = req.body ?? {};
    if (!name || !email || !tier) {
      res.status(400).json({ error: 'Customer name, email, and tier are required.' });
      return;
    }
    try {
      const result = mutations.insertCustomer({ id, name: String(name), email: String(email), tier: String(tier) });
      await worker.pollOnce();
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to insert customer' });
    }
  });

  router.delete('/source/customers/:id', rbac.requirePermission('source:write'), async (req, res) => {
    try {
      const result = mutations.deleteCustomer(req.params.id);
      await worker.pollOnce();
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to delete customer' });
    }
  });

  // 4. Events Endpoints
  router.get('/events', (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 75)));
    const operation = typeof req.query.operation === 'string' ? req.query.operation.toUpperCase() : '';
    const table = typeof req.query.table === 'string' ? req.query.table.toLowerCase() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (operation && ['INSERT', 'UPDATE', 'DELETE'].includes(operation)) {
      clauses.push('operation = ?');
      params.push(operation);
    }
    if (table && ALLOWED_TABLES.has(table as CdcTableName)) {
      clauses.push('table_name = ?');
      params.push(table);
    }
    if (search) {
      clauses.push('(record_id LIKE ? OR event_id LIKE ? OR transaction_id LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);

    const sourceEvents = db.sourceDb
      .prepare(`SELECT * FROM change_log ${whereSql} ORDER BY sequence_number DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;

    const processedMap = new Map<string, Record<string, unknown>>();
    const processedRows = db.replicaDb
      .prepare('SELECT event_id, status, latency_ms, processed_at, error_message FROM processed_events')
      .all() as Array<Record<string, unknown>>;
    for (const p of processedRows) {
      processedMap.set(String(p.event_id), p);
    }

    const quarantinedMap = new Map<string, Record<string, unknown>>();
    const quarantinedRows = db.replicaDb
      .prepare('SELECT event_id, reason, status FROM quarantined_events')
      .all() as Array<Record<string, unknown>>;
    for (const q of quarantinedRows) {
      quarantinedMap.set(String(q.event_id), q);
    }

    const events = sourceEvents.map((ev) => {
      const p = processedMap.get(String(ev.event_id));
      const q = quarantinedMap.get(String(ev.event_id));
      return {
        ...ev,
        before_data: ev.before_data ? JSON.parse(String(ev.before_data)) : null,
        after_data: ev.after_data ? JSON.parse(String(ev.after_data)) : null,
        processing_status: q && q.status === 'QUARANTINED' ? 'QUARANTINED' : p ? String(p.status) : 'PENDING',
        latency_ms: p ? Number(p.latency_ms) : null,
        processed_at: p ? String(p.processed_at) : null,
        error_message: q ? String(q.reason) : p?.error_message ? String(p.error_message) : null,
      };
    });

    res.json({ events });
  });

  router.get('/events/pending', (_req, res) => {
    const ckpt = worker.getLatestCheckpoint();
    const lastSeq = ckpt ? ckpt.last_sequence_number : 0;
    const rows = db.sourceDb
      .prepare('SELECT * FROM change_log WHERE sequence_number > ? ORDER BY sequence_number ASC LIMIT 200')
      .all(lastSeq) as Array<Record<string, unknown>>;
    res.json({
      checkpointSequence: lastSeq,
      pendingCount: rows.length,
      events: rows.map((ev) => ({
        ...ev,
        before_data: ev.before_data ? JSON.parse(String(ev.before_data)) : null,
        after_data: ev.after_data ? JSON.parse(String(ev.after_data)) : null,
      })),
    });
  });

  router.get('/events/:event_id', (req, res) => {
    const ev = db.sourceDb
      .prepare('SELECT * FROM change_log WHERE event_id = ?')
      .get(req.params.event_id) as Record<string, unknown> | undefined;
    if (!ev) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const processed = db.replicaDb
      .prepare('SELECT * FROM processed_events WHERE event_id = ?')
      .get(req.params.event_id) ?? null;

    res.json({
      ...ev,
      before_data: ev.before_data ? JSON.parse(String(ev.before_data)) : null,
      after_data: ev.after_data ? JSON.parse(String(ev.after_data)) : null,
      processed,
    });
  });

  router.post('/events/:event_id/replay', rbac.requirePermission('recovery:operate'), (req, res) => {
    try {
      const syntheticNewEventId = Boolean(req.body?.syntheticNewEventId);
      const result = worker.replayEventById(req.params.event_id, syntheticNewEventId);
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Replay failed' });
    }
  });

  // 5. Checkpoints Endpoints
  router.get('/checkpoints', (_req, res) => {
    const current = worker.getLatestCheckpoint();
    const state = worker.getRuntimeState();
    const failedEvents = (
      db.replicaDb.prepare("SELECT COUNT(*) as cnt FROM quarantined_events WHERE status = 'QUARANTINED'").get() as {
        cnt: number;
      }
    ).cnt;
    const outcomeCounts = db.replicaDb
      .prepare('SELECT status, COUNT(*) as count FROM processed_events GROUP BY status')
      .all();

    res.json({
      current,
      totalProcessed: state.totalProcessed,
      failedEvents,
      pendingEvents: state.pendingCount,
      outcomeCounts,
    });
  });

  router.get('/checkpoints/history', (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));
    const history = db.replicaDb
      .prepare('SELECT * FROM replication_checkpoints ORDER BY id DESC LIMIT ?')
      .all(limit);
    res.json({ history });
  });

  // 6. Reconciliation Endpoints
  router.post('/reconciliation/run', rbac.requirePermission('reconciliation:run'), (_req, res) => {
    const report = reconciliation.runReconciliation();
    res.json(report);
  });

  router.get('/reconciliation/reports', (_req, res) => {
    res.json({ reports: reconciliation.listReports(20) });
  });

  router.get('/reconciliation/reports/:report_id', (req, res) => {
    const report = reconciliation.getReportById(req.params.report_id);
    if (!report) {
      res.status(404).json({ error: 'Reconciliation report not found' });
      return;
    }
    res.json(report);
  });

  // 7. Recovery & Failure Simulation Endpoints
  router.post('/recovery/simulate-disconnect', rbac.requirePermission('recovery:operate'), (req, res) => {
    const target = req.body?.target === 'source' || req.body?.target === 'both' ? req.body.target : 'replica';
    res.json(worker.simulateDisconnect(target));
  });

  router.post('/recovery/simulate-failure', rbac.requirePermission('recovery:operate'), (req, res) => {
    const mode = req.body?.mode === 'crash_before_ack' ? 'crash_before_ack' : 'immediate';
    if (mode === 'crash_before_ack') {
      res.json(worker.armCrashBeforeAck());
      return;
    }
    res.json(worker.simulateImmediateFailure());
  });

  router.post('/recovery/reconnect', rbac.requirePermission('recovery:operate'), async (_req, res) => {
    const state = await worker.reconnectAndResume();
    res.json(state);
  });

  router.post('/recovery/replay', rbac.requirePermission('recovery:operate'), async (_req, res) => {
    const result = await worker.drainAllPending();
    res.json({
      ...result,
      state: worker.getRuntimeState(),
    });
  });

  router.post('/recovery/verify', rbac.requirePermission('recovery:operate'), async (_req, res) => {
    await worker.drainAllPending();
    const report = reconciliation.runReconciliation();
    res.json({
      state: worker.getRuntimeState(),
      reconciliation: report,
    });
  });

  router.post('/recovery/scenario-10-5-3', rbac.requirePermission('recovery:operate'), async (_req, res) => {
    const batch = mutations.runControlledWorkload({
      inserts: 10,
      updates: 5,
      deletes: 3,
      prefix: `sc_${Date.now().toString(36)}`,
    });
    if (!worker.getRuntimeState().paused && worker.getRuntimeState().sourceConnected && worker.getRuntimeState().replicaConnected) {
      await worker.pollOnce();
    }
    res.json({
      batch,
      state: worker.getRuntimeState(),
    });
  });

  // 8. Schema Registry Endpoints
  router.get('/schema/status', (_req, res) => {
    const sourceMeta = db.replicaDb
      .prepare("SELECT value FROM replication_metadata WHERE key = 'source_schema_version'")
      .get() as { value: string } | undefined;
    const replicaMeta = db.replicaDb
      .prepare("SELECT value FROM replication_metadata WHERE key = 'replica_schema_version'")
      .get() as { value: string } | undefined;
    const quarantined = db.replicaDb
      .prepare('SELECT * FROM quarantined_events ORDER BY sequence_number DESC LIMIT 25')
      .all();
    const schemas = db.replicaDb
      .prepare('SELECT * FROM schema_registry ORDER BY applied_at DESC')
      .all();

    const activeQuarantines = quarantined.filter((q: Record<string, unknown>) => q.status === 'QUARANTINED');

    res.json({
      sourceSchemaVersion: sourceMeta?.value ?? '1.0.0',
      replicaSchemaVersion: replicaMeta?.value ?? '1.0.0',
      compatibilityStatus: activeQuarantines.length > 0 ? 'Blocked (Incompatible Event Quarantined)' : 'Compatible',
      schemas,
      quarantinedEvents: quarantined,
    });
  });

  router.get('/schema/history', (_req, res) => {
    const history = db.replicaDb
      .prepare('SELECT * FROM schema_registry ORDER BY applied_at DESC')
      .all();
    res.json({ history });
  });

  router.post('/schema/inject-unsupported', rbac.requirePermission('schema:resolve'), async (req, res) => {
    const schemaVersion = typeof req.body?.schemaVersion === 'string' && req.body.schemaVersion.trim()
      ? req.body.schemaVersion.trim()
      : '2.5.0-breaking';
    const result = mutations.insertProduct(
      {
        name: 'Incompatible Payload Node',
        category: 'Compute',
        price: 199.0,
        quantity: 4,
      },
      schemaVersion
    );
    await worker.pollOnce();
    res.json({
      injectedEvent: result.event,
      state: worker.getRuntimeState(),
    });
  });

  router.post('/schema/quarantine/:event_id/resolve', rbac.requirePermission('schema:resolve'), async (req, res) => {
    const action = req.body?.action === 'approve_schema' ? 'approve_schema' : 'skip';
    try {
      worker.resolveQuarantinedEvent(req.params.event_id, action);
      await worker.drainAllPending();
      res.json(worker.getRuntimeState());
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Quarantine event not found' });
    }
  });

  // 9. Benchmark Endpoints
  router.post('/benchmark/run', rbac.requirePermission('benchmark:run'), async (req, res) => {
    const totalChanges = Math.min(5000, Math.max(50, Math.trunc(Number(req.body?.totalChanges || 1000))));
    const result = await benchmark.runControlledBenchmark(totalChanges);
    res.json(result);
  });

  router.get('/benchmark/results', (_req, res) => {
    res.json({ results: benchmark.listResults(20) });
  });

  // 10. Settings & Environment Endpoints
  router.get('/settings', (_req, res) => {
    const state = worker.getRuntimeState();
    const envMeta = db.replicaDb
      .prepare("SELECT value FROM replication_metadata WHERE key = 'environment'")
      .get() as { value: string } | undefined;

    res.json({
      environment: envMeta?.value ?? 'local-dual-db',
      driver: process.env.DB_DRIVER || 'sqlite-dual-instance',
      sourceDb: {
        name: 'cdc_source',
        mode: 'Authoritative Read/Write Transactional DB',
        connected: state.sourceConnected,
      },
      replicaDb: {
        name: 'cdc_replica',
        mode: 'Analytics Read-Only Target DB',
        connected: state.replicaConnected,
      },
      pollIntervalMs: state.pollIntervalMs,
      batchSize: state.batchSize,
    });
  });

  router.post('/settings', rbac.requirePermission('settings:write'), (req, res) => {
    const { pollIntervalMs, batchSize, environment } = req.body ?? {};
    worker.updateConfig({
      pollIntervalMs: pollIntervalMs !== undefined ? Number(pollIntervalMs) : undefined,
      batchSize: batchSize !== undefined ? Number(batchSize) : undefined,
    });
    if (typeof environment === 'string' && environment.trim()) {
      db.replicaDb
        .prepare("INSERT OR REPLACE INTO replication_metadata (key, value, updated_at) VALUES ('environment', ?, ?)")
        .run(environment.trim(), new Date().toISOString());
    }
    res.json({ ok: true, state: worker.getRuntimeState() });
  });

  router.post('/settings/reset', rbac.requirePermission('settings:write'), async (_req, res) => {
    db.resetAndReseed();
    await worker.reconnectAndResume();
    res.json({ ok: true, state: worker.getRuntimeState() });
  });

  return router;
}
