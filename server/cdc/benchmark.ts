import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SourceMutationService } from './sourceMutations';
import type { CdcReplicationWorker } from './worker';
import type { ReconciliationEngine } from './reconciliation';
import type { BenchmarkResult } from './types';

export class BenchmarkRunner {
  constructor(
    private readonly sourceDb: DatabaseSync,
    private readonly replicaDb: DatabaseSync,
    private readonly mutations: SourceMutationService,
    private readonly worker: CdcReplicationWorker,
    private readonly reconciliation: ReconciliationEngine
  ) {}

  public async runControlledBenchmark(totalChanges = 1000): Promise<BenchmarkResult> {
    const id = `bench_${crypto.randomBytes(4).toString('hex')}`;
    const startMs = performance.now();
    const startedAt = new Date().toISOString();

    // Split controlled workload: 60% inserts, 25% updates, 15% deletes
    const inserts = Math.round(totalChanges * 0.6);
    const updates = Math.round(totalChanges * 0.25);
    const deletes = totalChanges - inserts - updates;

    const seqBefore = (
      this.sourceDb.prepare('SELECT COALESCE(MAX(sequence_number), 0) as max_seq FROM change_log').get() as {
        max_seq: number;
      }
    ).max_seq;

    const workload = this.mutations.runControlledWorkload({
      inserts,
      updates,
      deletes,
      prefix: `bm_${Date.now().toString(36)}`,
    });

    const catchupStartMs = performance.now();
    await this.worker.drainAllPending();
    const endMs = performance.now();
    const endedAt = new Date().toISOString();

    const durationMs = Number((endMs - startMs).toFixed(2));
    const catchupTimeMs = Number((endMs - catchupStartMs).toFixed(2));
    const eventsPerSec = Number(((totalChanges / Math.max(1, durationMs)) * 1000).toFixed(2));

    const latStats = this.replicaDb
      .prepare(
        'SELECT COALESCE(AVG(latency_ms), 0) as avg_lat, COALESCE(MAX(latency_ms), 0) as max_lat FROM processed_events WHERE sequence_number > ? AND sequence_number <= ?'
      )
      .get(seqBefore, workload.lastSequence) as { avg_lat: number; max_lat: number };

    const recReport = this.reconciliation.runReconciliation();
    const keyMismatches = recReport.missing_records + recReport.extra_records + recReport.mismatched_records;

    const result: BenchmarkResult = {
      id,
      total_changes: totalChanges,
      started_at: startedAt,
      ended_at: endedAt,
      duration_ms: durationMs,
      events_per_sec: eventsPerSec,
      avg_latency_ms: Number(latStats.avg_lat.toFixed(2)),
      max_latency_ms: Number(latStats.max_lat.toFixed(2)),
      catchup_time_ms: catchupTimeMs,
      key_mismatches: keyMismatches,
      status: keyMismatches === 0 ? 'COMPLETED' : 'FAILED',
    };

    this.replicaDb
      .prepare(
        `INSERT INTO benchmark_results (
          id, total_changes, started_at, ended_at, duration_ms, events_per_sec,
          avg_latency_ms, max_latency_ms, catchup_time_ms, key_mismatches, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        result.id,
        result.total_changes,
        result.started_at,
        result.ended_at,
        result.duration_ms,
        result.events_per_sec,
        result.avg_latency_ms,
        result.max_latency_ms,
        result.catchup_time_ms,
        result.key_mismatches,
        result.status
      );

    this.replicaDb
      .prepare('INSERT INTO activity_log (event_type, title, detail, severity, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(
        'BENCHMARK_COMPLETED',
        `Benchmark completed · ${totalChanges} events`,
        `Processed ${totalChanges} changes in ${durationMs}ms (${eventsPerSec} events/s), ${keyMismatches} key mismatches.`,
        keyMismatches === 0 ? 'success' : 'warning',
        endedAt
      );

    return result;
  }

  public listResults(limit = 15): BenchmarkResult[] {
    return this.replicaDb
      .prepare('SELECT * FROM benchmark_results ORDER BY started_at DESC LIMIT ?')
      .all(limit) as unknown as BenchmarkResult[];
  }
}
