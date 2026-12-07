import type { DatabaseSync } from 'node:sqlite';
import type {
  ActivityEntry,
  CdcTableName,
  ChangeEvent,
  CheckpointRecord,
  PipelineStageState,
  QuarantinedEvent,
  ReplicationHealth,
} from './types';

export interface WorkerRuntimeState {
  health: ReplicationHealth;
  paused: boolean;
  sourceConnected: boolean;
  replicaConnected: boolean;
  workerRunning: boolean;
  crashBeforeAckArmed: boolean;
  pollIntervalMs: number;
  batchSize: number;
  lastSyncAt: string | null;
  lastError: string | null;
  retryCount: number;
  failureCount: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  totalProcessed: number;
  pendingCount: number;
  quarantinedCount: number;
  currentCheckpointSeq: number;
  lastEventId: string | null;
  pipelineStages: PipelineStageState[];
  recoveryTimeline: Array<{
    timestamp: string;
    step: string;
    detail: string;
    status: 'info' | 'success' | 'warning' | 'error';
  }>;
}

const VALID_TABLES: ReadonlySet<string> = new Set(['products', 'customers', 'orders']);

export class CdcReplicationWorker {
  private paused = false;
  private sourceConnected = true;
  private replicaConnected = true;
  private crashBeforeAckArmed = false;
  private pollIntervalMs = Number(process.env.CDC_POLL_INTERVAL_MS || 400);
  private batchSize = Number(process.env.CDC_BATCH_SIZE || 50);
  private lastSyncAt: string | null = null;
  private lastError: string | null = null;
  private retryCount = 0;
  private failureCount = 0;
  private recoveringUntil = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private pollingInFlight = false;
  private listeners: Set<(event: string, payload: unknown) => void> = new Set();

  private pipelineStages: PipelineStageState[] = [
    { stage: 'SOURCE_CHANGE', label: 'Source Change', status: 'completed', timestamp: null, detail: 'Awaiting next mutation' },
    { stage: 'EVENT_CREATED', label: 'Event Created', status: 'completed', timestamp: null, detail: 'Transactional outbox ready' },
    { stage: 'EVENT_FETCHED', label: 'Event Fetched', status: 'completed', timestamp: null, detail: 'Worker poll idle' },
    { stage: 'EVENT_VALIDATED', label: 'Event Validated', status: 'completed', timestamp: null, detail: 'Schema & idempotency verified' },
    { stage: 'REPLICA_UPDATED', label: 'Replica Updated', status: 'completed', timestamp: null, detail: 'Replica synchronized' },
    { stage: 'CHECKPOINT_COMMITTED', label: 'Checkpoint Committed', status: 'completed', timestamp: null, detail: 'Checkpoint durable' },
  ];

  private recoveryTimeline: WorkerRuntimeState['recoveryTimeline'] = [];

  constructor(
    private readonly sourceDb: DatabaseSync,
    private readonly replicaDb: DatabaseSync
  ) {
    const latestCkpt = this.getLatestCheckpoint();
    if (latestCkpt) {
      this.lastSyncAt = latestCkpt.last_processed_at;
      const ts = latestCkpt.last_processed_at;
      this.pipelineStages = this.pipelineStages.map((s) => ({ ...s, timestamp: ts }));
    }
  }

  public subscribe(listener: (event: string, payload: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: string, payload: unknown): void {
    for (const listener of this.listeners) {
      try {
        listener(event, payload);
      } catch {
        // Ignore SSE write errors from disconnected clients
      }
    }
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, this.pollIntervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public updateConfig(params: { pollIntervalMs?: number; batchSize?: number }): void {
    if (params.pollIntervalMs && params.pollIntervalMs >= 100 && params.pollIntervalMs <= 10000) {
      this.pollIntervalMs = Math.trunc(params.pollIntervalMs);
      if (this.timer) {
        this.stop();
        this.start();
      }
    }
    if (params.batchSize && params.batchSize >= 1 && params.batchSize <= 500) {
      this.batchSize = Math.trunc(params.batchSize);
    }
    this.emit('state', this.getRuntimeState());
  }

  private logActivity(
    eventType: string,
    title: string,
    detail: string,
    severity: ActivityEntry['severity']
  ): void {
    const now = new Date().toISOString();
    this.replicaDb
      .prepare('INSERT INTO activity_log (event_type, title, detail, severity, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(eventType, title, detail, severity, now);
    this.emit('activity', { event_type: eventType, title, detail, severity, created_at: now });
  }

  private addRecoveryStep(
    step: string,
    detail: string,
    status: 'info' | 'success' | 'warning' | 'error'
  ): void {
    this.recoveryTimeline.unshift({
      timestamp: new Date().toISOString(),
      step,
      detail,
      status,
    });
    if (this.recoveryTimeline.length > 50) {
      this.recoveryTimeline.length = 50;
    }
  }

  public getLatestCheckpoint(): CheckpointRecord | null {
    const row = this.replicaDb
      .prepare('SELECT * FROM replication_checkpoints ORDER BY id DESC LIMIT 1')
      .get() as CheckpointRecord | undefined;
    return row ?? null;
  }

  private getSupportedSchemas(): Set<string> {
    const rows = this.replicaDb
      .prepare("SELECT version FROM schema_registry WHERE status IN ('ACTIVE', 'COMPATIBLE')")
      .all() as Array<{ version: string }>;
    return new Set(rows.map((r) => r.version));
  }

  private getQuarantinedPendingCount(): number {
    const row = this.replicaDb
      .prepare("SELECT COUNT(*) as cnt FROM quarantined_events WHERE status = 'QUARANTINED'")
      .get() as { cnt: number };
    return row.cnt;
  }

  public getPendingCount(): number {
    const ckpt = this.getLatestCheckpoint();
    const lastSeq = ckpt ? ckpt.last_sequence_number : 0;
    const row = this.sourceDb
      .prepare('SELECT COUNT(*) as cnt FROM change_log WHERE sequence_number > ?')
      .get(lastSeq) as { cnt: number };
    return row.cnt;
  }

  public computeHealth(): ReplicationHealth {
    if (!this.sourceConnected || !this.replicaConnected) {
      return 'Disconnected';
    }
    const quarantined = this.getQuarantinedPendingCount();
    if (this.lastError || quarantined > 0) {
      return 'Failed';
    }
    const pending = this.getPendingCount();
    if (Date.now() < this.recoveringUntil) {
      return 'Recovering';
    }
    if (this.paused || pending > 0) {
      return 'Delayed';
    }
    return 'Healthy';
  }

  public getRuntimeState(): WorkerRuntimeState {
    const ckpt = this.getLatestCheckpoint();
    const stats = this.replicaDb
      .prepare(
        'SELECT COUNT(*) as total, COALESCE(AVG(latency_ms), 0) as avg_lat, COALESCE(MAX(latency_ms), 0) as max_lat FROM processed_events'
      )
      .get() as { total: number; avg_lat: number; max_lat: number };

    return {
      health: this.computeHealth(),
      paused: this.paused,
      sourceConnected: this.sourceConnected,
      replicaConnected: this.replicaConnected,
      workerRunning: !this.paused && this.sourceConnected && this.replicaConnected && !this.lastError,
      crashBeforeAckArmed: this.crashBeforeAckArmed,
      pollIntervalMs: this.pollIntervalMs,
      batchSize: this.batchSize,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      retryCount: this.retryCount,
      failureCount: this.failureCount,
      avgLatencyMs: Number(stats.avg_lat.toFixed(2)),
      maxLatencyMs: Number(stats.max_lat.toFixed(2)),
      totalProcessed: stats.total,
      pendingCount: this.getPendingCount(),
      quarantinedCount: this.getQuarantinedPendingCount(),
      currentCheckpointSeq: ckpt ? ckpt.last_sequence_number : 0,
      lastEventId: ckpt ? ckpt.last_event_id : null,
      pipelineStages: this.pipelineStages,
      recoveryTimeline: this.recoveryTimeline,
    };
  }

  // Operator Controls
  public pause(): WorkerRuntimeState {
    this.paused = true;
    this.logActivity('REPLICATION_PAUSED', 'Replication worker paused', 'Operator paused CDC polling; source mutations will queue in change_log.', 'warning');
    this.addRecoveryStep('Pause Replication', 'Worker polling suspended by operator.', 'warning');
    this.emit('state', this.getRuntimeState());
    return this.getRuntimeState();
  }

  public async resume(): Promise<WorkerRuntimeState> {
    this.paused = false;
    this.lastError = null;
    this.recoveringUntil = Date.now() + 2500;
    this.logActivity('REPLICATION_RESUMED', 'Replication worker resumed', 'Worker reconnected to stream and catching up pending events.', 'info');
    this.addRecoveryStep('Resume Replication', 'Worker polling resumed; draining pending change_log events.', 'info');
    await this.pollOnce();
    this.recoveringUntil = 0;
    this.emit('state', this.getRuntimeState());
    return this.getRuntimeState();
  }

  public simulateDisconnect(target: 'source' | 'replica' | 'both'): WorkerRuntimeState {
    if (target === 'source' || target === 'both') this.sourceConnected = false;
    if (target === 'replica' || target === 'both') this.replicaConnected = false;
    this.failureCount++;
    const label = target === 'both' ? 'Source & Replica' : target === 'source' ? 'Source DB' : 'Replica DB';
    this.lastError = `${label} connection interrupted by operator simulation.`;
    this.logActivity('REPLICATION_INTERRUPTED', `${label} disconnected`, this.lastError, 'error');
    this.addRecoveryStep(`Simulate ${label} Disconnect`, this.lastError, 'error');
    this.emit('state', this.getRuntimeState());
    return this.getRuntimeState();
  }

  public async reconnectAndResume(): Promise<WorkerRuntimeState> {
    this.sourceConnected = true;
    this.replicaConnected = true;
    this.paused = false;
    this.lastError = null;
    this.recoveringUntil = Date.now() + 2500;
    this.logActivity('REPLICATION_RESUMED', 'Database links restored', 'Source and replica connections restored; draining queued events.', 'success');
    this.addRecoveryStep('Reconnect & Resume', 'Both PostgreSQL-compatible endpoints reconnected; draining backlog.', 'success');
    await this.drainAllPending();
    this.recoveringUntil = 0;
    this.emit('state', this.getRuntimeState());
    return this.getRuntimeState();
  }

  public armCrashBeforeAck(): WorkerRuntimeState {
    this.crashBeforeAckArmed = true;
    this.addRecoveryStep(
      'Crash-Before-Ack Armed',
      'Worker will crash immediately after committing replica mutation and before advancing checkpoint.',
      'warning'
    );
    this.emit('state', this.getRuntimeState());
    return this.getRuntimeState();
  }

  public simulateImmediateFailure(): WorkerRuntimeState {
    this.paused = true;
    this.failureCount++;
    this.lastError = 'Simulated worker process fault (SIGKILL before checkpoint acknowledgement).';
    this.logActivity('WORKER_FAILURE', 'Worker failure simulated', this.lastError, 'error');
    this.addRecoveryStep('Simulate Worker Failure', this.lastError, 'error');
    this.emit('state', this.getRuntimeState());
    return this.getRuntimeState();
  }

  public async drainAllPending(): Promise<{ processed: number; skippedDuplicates: number; skippedStale: number }> {
    let totalProcessed = 0;
    let totalDup = 0;
    let totalStale = 0;

    if (!this.sourceConnected || !this.replicaConnected || this.paused) {
      return { processed: 0, skippedDuplicates: 0, skippedStale: 0 };
    }

    // Drain batches until caught up or blocked by quarantine/error
    for (let guard = 0; guard < 100; guard++) {
      const res = await this.pollOnce(true);
      totalProcessed += res.processed;
      totalDup += res.skippedDuplicates;
      totalStale += res.skippedStale;
      if (res.processed === 0 && res.skippedDuplicates === 0 && res.skippedStale === 0) break;
      if (res.blocked) break;
    }

    return { processed: totalProcessed, skippedDuplicates: totalDup, skippedStale: totalStale };
  }

  private parseEventRow(row: {
    sequence_number: number;
    event_id: string;
    transaction_id: string;
    table_name: CdcTableName;
    record_id: string;
    operation: 'INSERT' | 'UPDATE' | 'DELETE';
    before_data: string | null;
    after_data: string | null;
    record_version: number;
    schema_version: string;
    created_at: string;
  }): ChangeEvent {
    return {
      ...row,
      before_data: row.before_data ? (JSON.parse(row.before_data) as Record<string, unknown>) : null,
      after_data: row.after_data ? (JSON.parse(row.after_data) as Record<string, unknown>) : null,
    };
  }

  public async pollOnce(bypassPauseCheck = false): Promise<{
    processed: number;
    skippedDuplicates: number;
    skippedStale: number;
    blocked: boolean;
  }> {
    if (this.pollingInFlight) {
      return { processed: 0, skippedDuplicates: 0, skippedStale: 0, blocked: false };
    }
    this.pollingInFlight = true;

    try {
      if (!this.sourceConnected || !this.replicaConnected) {
        this.retryCount++;
        return { processed: 0, skippedDuplicates: 0, skippedStale: 0, blocked: true };
      }
      if (this.paused && !bypassPauseCheck) {
        return { processed: 0, skippedDuplicates: 0, skippedStale: 0, blocked: true };
      }

      // If head event is quarantined and unresolved, refuse to advance past it (Acceptance Test 10)
      const activeQuarantine = this.replicaDb
        .prepare("SELECT * FROM quarantined_events WHERE status = 'QUARANTINED' ORDER BY sequence_number ASC LIMIT 1")
        .get() as QuarantinedEvent | undefined;
      if (activeQuarantine) {
        this.lastError = `Blocked by quarantined event #${activeQuarantine.sequence_number} (unsupported schema ${activeQuarantine.schema_version}).`;
        return { processed: 0, skippedDuplicates: 0, skippedStale: 0, blocked: true };
      }

      const ckpt = this.getLatestCheckpoint();
      const lastSeq = ckpt ? ckpt.last_sequence_number : 0;

      const rawRows = this.sourceDb
        .prepare('SELECT * FROM change_log WHERE sequence_number > ? ORDER BY sequence_number ASC LIMIT ?')
        .all(lastSeq, this.batchSize) as Array<{
        sequence_number: number;
        event_id: string;
        transaction_id: string;
        table_name: CdcTableName;
        record_id: string;
        operation: 'INSERT' | 'UPDATE' | 'DELETE';
        before_data: string | null;
        after_data: string | null;
        record_version: number;
        schema_version: string;
        created_at: string;
      }>;

      if (rawRows.length === 0) {
        this.recordMetricSnapshot(0);
        return { processed: 0, skippedDuplicates: 0, skippedStale: 0, blocked: false };
      }

      let processed = 0;
      let skippedDuplicates = 0;
      let skippedStale = 0;

      for (const rawRow of rawRows) {
        const event = this.parseEventRow(rawRow);
        const outcome = this.applySingleEvent(event, { advanceCheckpoint: true });
        if (outcome === 'APPLIED') processed++;
        else if (outcome === 'SKIPPED_DUPLICATE') skippedDuplicates++;
        else if (outcome === 'SKIPPED_STALE') skippedStale++;
        else if (outcome === 'QUARANTINED' || outcome === 'CRASHED_BEFORE_ACK') {
          this.recordMetricSnapshot(this.getPendingCount());
          this.emit('state', this.getRuntimeState());
          return { processed, skippedDuplicates, skippedStale, blocked: true };
        }
      }

      this.recordMetricSnapshot(this.getPendingCount());
      this.emit('state', this.getRuntimeState());
      return { processed, skippedDuplicates, skippedStale, blocked: false };
    } finally {
      this.pollingInFlight = false;
    }
  }

  public applySingleEvent(
    event: ChangeEvent,
    options: { advanceCheckpoint: boolean }
  ): 'APPLIED' | 'SKIPPED_DUPLICATE' | 'SKIPPED_STALE' | 'QUARANTINED' | 'CRASHED_BEFORE_ACK' {
    const fetchTs = new Date().toISOString();
    this.pipelineStages = [
      {
        stage: 'SOURCE_CHANGE',
        label: 'Source Change',
        status: 'completed',
        timestamp: event.created_at,
        detail: `${event.operation} on ${event.table_name} (${event.record_id}) v${event.record_version}`,
      },
      {
        stage: 'EVENT_CREATED',
        label: 'Event Created',
        status: 'completed',
        timestamp: event.created_at,
        detail: `Sequence #${event.sequence_number} · ${event.event_id.slice(0, 8)}`,
      },
      {
        stage: 'EVENT_FETCHED',
        label: 'Event Fetched',
        status: 'completed',
        timestamp: fetchTs,
        detail: `Fetched in batch from change_log`,
      },
      {
        stage: 'EVENT_VALIDATED',
        label: 'Event Validated',
        status: 'active',
        timestamp: fetchTs,
        detail: `Validating schema ${event.schema_version} & idempotency`,
      },
      {
        stage: 'REPLICA_UPDATED',
        label: 'Replica Updated',
        status: 'pending',
        timestamp: null,
        detail: 'Waiting for transactional apply',
      },
      {
        stage: 'CHECKPOINT_COMMITTED',
        label: 'Checkpoint Committed',
        status: 'pending',
        timestamp: null,
        detail: 'Waiting for commit',
      },
    ];

    // 1. Validate table & schema compatibility gate (Acceptance Test 10)
    const supportedSchemas = this.getSupportedSchemas();
    if (!VALID_TABLES.has(event.table_name) || !supportedSchemas.has(event.schema_version)) {
      const reason = !VALID_TABLES.has(event.table_name)
        ? `Unknown target table "${event.table_name}".`
        : `Unsupported schema version "${event.schema_version}". Supported: ${Array.from(supportedSchemas).join(', ')}.`;

      this.replicaDb
        .prepare(
          `INSERT OR IGNORE INTO quarantined_events (
            event_id, sequence_number, table_name, record_id, operation, schema_version, reason, payload_json, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'QUARANTINED', ?)`
        )
        .run(
          event.event_id,
          event.sequence_number,
          event.table_name,
          event.record_id,
          event.operation,
          event.schema_version,
          reason,
          JSON.stringify(event),
          fetchTs
        );

      this.failureCount++;
      this.lastError = reason;
      this.pipelineStages[3] = { ...this.pipelineStages[3], status: 'failed', detail: reason };
      this.pipelineStages[4] = { ...this.pipelineStages[4], status: 'blocked', detail: 'Blocked by schema gate' };
      this.pipelineStages[5] = { ...this.pipelineStages[5], status: 'blocked', detail: 'Checkpoint held at prior seq' };
      this.logActivity('SCHEMA_QUARANTINED', `Event #${event.sequence_number} quarantined`, reason, 'error');
      this.addRecoveryStep('Schema Compatibility Gate', reason, 'error');
      return 'QUARANTINED';
    }

    const validatedTs = new Date().toISOString();
    this.pipelineStages[3] = {
      ...this.pipelineStages[3],
      status: 'completed',
      timestamp: validatedTs,
      detail: `Schema ${event.schema_version} compatible`,
    };

    const latencyMs = Math.max(0.5, Number((Date.now() - Date.parse(event.created_at)).toFixed(2)));
    const processedAt = new Date().toISOString();

    // Atomic replica transaction: Check idempotency + version/tombstone + apply + record processed + (optionally) advance checkpoint
    let outcome: 'APPLIED' | 'SKIPPED_DUPLICATE' | 'SKIPPED_STALE' = 'APPLIED';

    this.replicaDb.exec('BEGIN IMMEDIATE');
    try {
      // 2. Duplicate Event ID Idempotency Check
      const existingProcessed = this.replicaDb
        .prepare('SELECT event_id FROM processed_events WHERE event_id = ?')
        .get(event.event_id) as { event_id: string } | undefined;

      if (existingProcessed) {
        outcome = 'SKIPPED_DUPLICATE';
      } else {
        // 3. Version & Tombstone Check
        const currentReplicaRow = this.replicaDb
          .prepare(`SELECT version, is_deleted FROM ${event.table_name} WHERE id = ?`)
          .get(event.record_id) as { version: number; is_deleted: number } | undefined;

        if (currentReplicaRow && event.record_version <= currentReplicaRow.version) {
          outcome = 'SKIPPED_STALE';
        } else {
          // Apply change to replica
          this.applyTableMutation(event);
          outcome = 'APPLIED';
        }

        // Record processed event
        this.replicaDb
          .prepare(
            `INSERT INTO processed_events (
              event_id, sequence_number, table_name, record_id, operation, record_version,
              schema_version, status, latency_ms, processed_at, error_message
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
          )
          .run(
            event.event_id,
            event.sequence_number,
            event.table_name,
            event.record_id,
            event.operation,
            event.record_version,
            event.schema_version,
            outcome,
            latencyMs,
            processedAt
          );
      }

      // Crash-Before-Ack Simulation (Acceptance Test 6)
      if (this.crashBeforeAckArmed && options.advanceCheckpoint) {
        this.replicaDb.exec('COMMIT');
        this.crashBeforeAckArmed = false;
        this.paused = true;
        this.failureCount++;
        this.lastError = `Simulated worker crash after replica commit for sequence #${event.sequence_number} before checkpoint ack.`;
        this.pipelineStages[4] = {
          ...this.pipelineStages[4],
          status: 'completed',
          timestamp: processedAt,
          detail: 'Replica transaction committed',
        };
        this.pipelineStages[5] = {
          ...this.pipelineStages[5],
          status: 'failed',
          timestamp: null,
          detail: 'Crash before checkpoint ack!',
        };
        this.logActivity('WORKER_CRASH_SIMULATED', 'Crash before checkpoint ack', this.lastError, 'error');
        this.addRecoveryStep('Crash Before Ack', this.lastError, 'error');
        return 'CRASHED_BEFORE_ACK';
      }

      // 4. Advance persistent checkpoint ONLY if sequence > current checkpoint and advanceCheckpoint is true
      if (options.advanceCheckpoint) {
        const currentCkpt = this.getLatestCheckpoint();
        const currentSeq = currentCkpt ? currentCkpt.last_sequence_number : 0;
        if (event.sequence_number > currentSeq) {
          this.replicaDb
            .prepare(
              `INSERT INTO replication_checkpoints (
                checkpoint_name, last_sequence_number, last_event_id, last_processed_at, events_in_batch, status
              ) VALUES (?, ?, ?, ?, 1, ?)`
            )
            .run('primary_cdc_stream', event.sequence_number, event.event_id, processedAt, 'COMMITTED');
        }
      }

      this.replicaDb.exec('COMMIT');
    } catch (err) {
      this.replicaDb.exec('ROLLBACK');
      throw err;
    }

    const ackTs = new Date().toISOString();
    this.lastSyncAt = ackTs;

    this.pipelineStages[4] = {
      ...this.pipelineStages[4],
      status: 'completed',
      timestamp: processedAt,
      detail:
        outcome === 'APPLIED'
          ? `Applied ${event.operation} to replica.${event.table_name}`
          : outcome === 'SKIPPED_DUPLICATE'
            ? `Idempotency guard skipped duplicate ${event.event_id.slice(0, 8)}`
            : `Version guard skipped stale v${event.record_version}`,
    };
    this.pipelineStages[5] = {
      ...this.pipelineStages[5],
      status: 'completed',
      timestamp: ackTs,
      detail: options.advanceCheckpoint ? `Checkpoint committed at seq #${event.sequence_number}` : 'Replay verified (checkpoint unchanged)',
    };

    if (outcome === 'APPLIED') {
      this.logActivity(
        event.operation === 'INSERT'
          ? 'RECORD_INSERTED'
          : event.operation === 'UPDATE'
            ? 'RECORD_UPDATED'
            : 'RECORD_DELETED',
        `${event.operation} ${event.table_name} · ${event.record_id}`,
        `Applied seq #${event.sequence_number} (v${event.record_version}) in ${latencyMs}ms.`,
        'success'
      );
    } else if (outcome === 'SKIPPED_DUPLICATE') {
      this.logActivity(
        'DUPLICATE_SKIPPED',
        `Duplicate event skipped · ${event.event_id.slice(0, 8)}`,
        `Idempotency guard prevented duplicate replay of seq #${event.sequence_number}.`,
        'info'
      );
    } else {
      this.logActivity(
        'STALE_EVENT_SKIPPED',
        `Stale event ignored · ${event.record_id}`,
        `Rejected v${event.record_version} replay because replica holds newer version or tombstone.`,
        'warning'
      );
    }

    return outcome;
  }

  private applyTableMutation(event: ChangeEvent): void {
    const payload = event.after_data || event.before_data;
    if (!payload) {
      throw new Error(`Event ${event.event_id} has neither after_data nor before_data`);
    }

    if (event.operation === 'DELETE') {
      const deletedAt = (payload.deleted_at as string) || new Date().toISOString();
      const updatedAt = (payload.updated_at as string) || deletedAt;

      if (event.table_name === 'products') {
        this.replicaDb
          .prepare(
            `INSERT INTO products (id, name, category, price, quantity, version, updated_at, deleted_at, is_deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
             ON CONFLICT(id) DO UPDATE SET
               version = excluded.version,
               updated_at = excluded.updated_at,
               deleted_at = excluded.deleted_at,
               is_deleted = 1`
          )
          .run(
            event.record_id,
            String(payload.name ?? ''),
            String(payload.category ?? ''),
            Number(payload.price ?? 0),
            Number(payload.quantity ?? 0),
            event.record_version,
            updatedAt,
            deletedAt
          );
      } else if (event.table_name === 'customers') {
        this.replicaDb
          .prepare(
            `INSERT INTO customers (id, name, email, tier, version, updated_at, deleted_at, is_deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1)
             ON CONFLICT(id) DO UPDATE SET
               version = excluded.version,
               updated_at = excluded.updated_at,
               deleted_at = excluded.deleted_at,
               is_deleted = 1`
          )
          .run(
            event.record_id,
            String(payload.name ?? ''),
            String(payload.email ?? ''),
            String(payload.tier ?? ''),
            event.record_version,
            updatedAt,
            deletedAt
          );
      } else if (event.table_name === 'orders') {
        this.replicaDb
          .prepare(
            `INSERT INTO orders (id, customer_id, product_id, quantity, total_amount, status, version, updated_at, deleted_at, is_deleted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
             ON CONFLICT(id) DO UPDATE SET
               version = excluded.version,
               updated_at = excluded.updated_at,
               deleted_at = excluded.deleted_at,
               is_deleted = 1`
          )
          .run(
            event.record_id,
            String(payload.customer_id ?? ''),
            String(payload.product_id ?? ''),
            Number(payload.quantity ?? 0),
            Number(payload.total_amount ?? 0),
            String(payload.status ?? ''),
            event.record_version,
            updatedAt,
            deletedAt
          );
      }
      return;
    }

    // INSERT or UPDATE
    const updatedAt = String(payload.updated_at ?? new Date().toISOString());
    if (event.table_name === 'products') {
      this.replicaDb
        .prepare(
          `INSERT INTO products (id, name, category, price, quantity, version, updated_at, deleted_at, is_deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             category = excluded.category,
             price = excluded.price,
             quantity = excluded.quantity,
             version = excluded.version,
             updated_at = excluded.updated_at,
             deleted_at = NULL,
             is_deleted = 0`
        )
        .run(
          event.record_id,
          String(payload.name),
          String(payload.category),
          Number(payload.price),
          Number(payload.quantity),
          event.record_version,
          updatedAt
        );
    } else if (event.table_name === 'customers') {
      this.replicaDb
        .prepare(
          `INSERT INTO customers (id, name, email, tier, version, updated_at, deleted_at, is_deleted)
           VALUES (?, ?, ?, ?, ?, ?, NULL, 0)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             email = excluded.email,
             tier = excluded.tier,
             version = excluded.version,
             updated_at = excluded.updated_at,
             deleted_at = NULL,
             is_deleted = 0`
        )
        .run(
          event.record_id,
          String(payload.name),
          String(payload.email),
          String(payload.tier),
          event.record_version,
          updatedAt
        );
    } else if (event.table_name === 'orders') {
      this.replicaDb
        .prepare(
          `INSERT INTO orders (id, customer_id, product_id, quantity, total_amount, status, version, updated_at, deleted_at, is_deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)
           ON CONFLICT(id) DO UPDATE SET
             customer_id = excluded.customer_id,
             product_id = excluded.product_id,
             quantity = excluded.quantity,
             total_amount = excluded.total_amount,
             status = excluded.status,
             version = excluded.version,
             updated_at = excluded.updated_at,
             deleted_at = NULL,
             is_deleted = 0`
        )
        .run(
          event.record_id,
          String(payload.customer_id),
          String(payload.product_id),
          Number(payload.quantity),
          Number(payload.total_amount),
          String(payload.status),
          event.record_version,
          updatedAt
        );
    }
  }

  public replayEventById(eventId: string, syntheticNewEventId = false): {
    outcome: string;
    event: ChangeEvent;
  } {
    const raw = this.sourceDb.prepare('SELECT * FROM change_log WHERE event_id = ?').get(eventId) as
      | {
          sequence_number: number;
          event_id: string;
          transaction_id: string;
          table_name: CdcTableName;
          record_id: string;
          operation: 'INSERT' | 'UPDATE' | 'DELETE';
          before_data: string | null;
          after_data: string | null;
          record_version: number;
          schema_version: string;
          created_at: string;
        }
      | undefined;

    if (!raw) {
      throw new Error(`Event ${eventId} not found in source change_log`);
    }

    const parsed = this.parseEventRow(raw);
    if (syntheticNewEventId) {
      // Simulates an older record-version payload arriving under a brand-new event_id (Test 5: Old Event Replay)
      parsed.event_id = `${parsed.event_id}_replay_${Date.now()}`;
    }

    const outcome = this.applySingleEvent(parsed, { advanceCheckpoint: false });
    this.emit('state', this.getRuntimeState());
    return { outcome, event: parsed };
  }

  public resolveQuarantinedEvent(eventId: string, action: 'skip' | 'approve_schema'): WorkerRuntimeState {
    const row = this.replicaDb
      .prepare('SELECT * FROM quarantined_events WHERE event_id = ?')
      .get(eventId) as QuarantinedEvent | undefined;
    if (!row) {
      throw new Error(`Quarantined event ${eventId} not found`);
    }

    const now = new Date().toISOString();
    this.replicaDb.exec('BEGIN IMMEDIATE');
    try {
      if (action === 'approve_schema') {
        this.replicaDb
          .prepare(
            `INSERT OR REPLACE INTO schema_registry (version, status, description, compatible_with, applied_at)
             VALUES (?, 'COMPATIBLE', 'Operator approved schema version for backward-compatible ingestion.', ?, ?)`
          )
          .run(row.schema_version, `1.0.0,${row.schema_version}`, now);
        this.replicaDb
          .prepare("DELETE FROM quarantined_events WHERE event_id = ?")
          .run(eventId);
      } else {
        // Mark resolved & advance checkpoint past quarantined event without applying unsafe payload
        this.replicaDb
          .prepare("UPDATE quarantined_events SET status = 'RESOLVED' WHERE event_id = ?")
          .run(eventId);
        this.replicaDb
          .prepare(
            `INSERT INTO processed_events (
              event_id, sequence_number, table_name, record_id, operation, record_version,
              schema_version, status, latency_ms, processed_at, error_message
            ) VALUES (?, ?, ?, ?, ?, 0, ?, 'QUARANTINED', 0, ?, ?)`
          )
          .run(row.event_id, row.sequence_number, row.table_name, row.record_id, row.operation, row.schema_version, now, row.reason);
        const ckpt = this.getLatestCheckpoint();
        if (!ckpt || row.sequence_number > ckpt.last_sequence_number) {
          this.replicaDb
            .prepare(
              `INSERT INTO replication_checkpoints (
                checkpoint_name, last_sequence_number, last_event_id, last_processed_at, events_in_batch, status
              ) VALUES ('primary_cdc_stream', ?, ?, ?, 1, 'SKIPPED_QUARANTINE')`
            )
            .run(row.sequence_number, row.event_id, now);
        }
      }
      this.replicaDb.exec('COMMIT');
    } catch (err) {
      this.replicaDb.exec('ROLLBACK');
      throw err;
    }

    this.lastError = null;
    this.logActivity(
      'QUARANTINE_RESOLVED',
      `Quarantined event #${row.sequence_number} ${action === 'approve_schema' ? 'approved' : 'skipped'}`,
      `Operator resolved schema gate block for schema ${row.schema_version}.`,
      'info'
    );
    this.addRecoveryStep('Resolve Quarantined Event', `Action: ${action} on event #${row.sequence_number}.`, 'info');
    this.emit('state', this.getRuntimeState());
    return this.getRuntimeState();
  }

  private recordMetricSnapshot(pendingEvents: number): void {
    const srcCount = this.getActiveRecordCount(this.sourceDb, false);
    const repCount = this.getActiveRecordCount(this.replicaDb, true);
    const stats = this.replicaDb
      .prepare('SELECT COALESCE(AVG(latency_ms), 0) as avg_lat FROM (SELECT latency_ms FROM processed_events ORDER BY sequence_number DESC LIMIT 25)')
      .get() as { avg_lat: number };
    const oneMinAgo = new Date(Date.now() - 60_000).toISOString();
    const recentCount = this.replicaDb
      .prepare('SELECT COUNT(*) as cnt FROM processed_events WHERE processed_at >= ?')
      .get(oneMinAgo) as { cnt: number };

    const lastSnap = this.replicaDb
      .prepare('SELECT recorded_at FROM metrics_snapshots ORDER BY id DESC LIMIT 1')
      .get() as { recorded_at: string } | undefined;

    // Throttle snapshots to at most once every 3 seconds unless pending changed meaningfully
    if (lastSnap && Date.now() - Date.parse(lastSnap.recorded_at) < 3000) {
      return;
    }

    this.replicaDb
      .prepare(
        'INSERT INTO metrics_snapshots (recorded_at, lag_ms, events_per_min, pending_events, error_count, source_records, replica_records) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        new Date().toISOString(),
        Number(stats.avg_lat.toFixed(2)),
        recentCount.cnt,
        pendingEvents,
        this.failureCount,
        srcCount,
        repCount
      );

    // Keep last 120 snapshots bounded
    this.replicaDb.exec('DELETE FROM metrics_snapshots WHERE id NOT IN (SELECT id FROM metrics_snapshots ORDER BY id DESC LIMIT 120)');
  }

  public getActiveRecordCount(db: DatabaseSync, isReplica: boolean): number {
    const filter = isReplica ? 'is_deleted = 0' : 'deleted_at IS NULL';
    const p = (db.prepare(`SELECT COUNT(*) as cnt FROM products WHERE ${filter}`).get() as { cnt: number }).cnt;
    const c = (db.prepare(`SELECT COUNT(*) as cnt FROM customers WHERE ${filter}`).get() as { cnt: number }).cnt;
    const o = (db.prepare(`SELECT COUNT(*) as cnt FROM orders WHERE ${filter}`).get() as { cnt: number }).cnt;
    return p + c + o;
  }
}
