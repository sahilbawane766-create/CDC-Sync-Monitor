import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DualDatabaseManager } from '../db/dualDb';
import { SourceMutationService } from './sourceMutations';
import { CdcReplicationWorker } from './worker';
import { ReconciliationEngine } from './reconciliation';
import { BenchmarkRunner } from './benchmark';

function createHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdc-test-'));
  const db = new DualDatabaseManager({
    sourcePath: path.join(tmpDir, 'cdc_source.db'),
    replicaPath: path.join(tmpDir, 'cdc_replica.db'),
  });
  db.seedInitialDatasetIfEmpty();
  const mutations = new SourceMutationService(db.sourceDb);
  const worker = new CdcReplicationWorker(db.sourceDb, db.replicaDb);
  const reconciliation = new ReconciliationEngine(db.sourceDb, db.replicaDb);
  const benchmark = new BenchmarkRunner(db.sourceDb, db.replicaDb, mutations, worker, reconciliation);

  return {
    tmpDir,
    db,
    mutations,
    worker,
    reconciliation,
    benchmark,
    cleanup() {
      worker.stop();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('TEST 1: INSERT REPLICATION — inserts product in source and replicates to replica', async () => {
  const h = createHarness();
  try {
    const { record } = h.mutations.insertProduct({
      id: 'prd_test_1',
      name: 'Telemetry Switch',
      category: 'Networking',
      price: 299.5,
      quantity: 42,
    });
    await h.worker.pollOnce();

    const rep = h.db.replicaDb
      .prepare('SELECT * FROM products WHERE id = ? AND is_deleted = 0')
      .get(record.id) as { id: string; name: string; price: number; version: number } | undefined;

    assert.ok(rep);
    assert.equal(rep.name, 'Telemetry Switch');
    assert.equal(rep.price, 299.5);
    assert.equal(rep.version, 1);
  } finally {
    h.cleanup();
  }
});

test('TEST 2: UPDATE REPLICATION — updates product and replicates latest version', async () => {
  const h = createHarness();
  try {
    const { record } = h.mutations.insertProduct({
      id: 'prd_test_2',
      name: 'Edge Router',
      category: 'Networking',
      price: 150,
      quantity: 10,
    });
    await h.worker.pollOnce();

    h.mutations.updateProduct(record.id, { price: 195.75, quantity: 25 });
    await h.worker.pollOnce();

    const rep = h.db.replicaDb
      .prepare('SELECT * FROM products WHERE id = ? AND is_deleted = 0')
      .get(record.id) as { price: number; quantity: number; version: number } | undefined;

    assert.ok(rep);
    assert.equal(rep.price, 195.75);
    assert.equal(rep.quantity, 25);
    assert.equal(rep.version, 2);
  } finally {
    h.cleanup();
  }
});

test('TEST 3: DELETE REPLICATION — deletes product and prevents resurrection', async () => {
  const h = createHarness();
  try {
    const { record, event: insertEvent } = h.mutations.insertProduct({
      id: 'prd_test_3',
      name: 'Transient Sensor',
      category: 'Observability',
      price: 49,
      quantity: 5,
    });
    await h.worker.pollOnce();

    h.mutations.deleteProduct(record.id);
    await h.worker.pollOnce();

    const activeRep = h.db.replicaDb
      .prepare('SELECT * FROM products WHERE id = ? AND is_deleted = 0')
      .get(record.id);
    assert.equal(activeRep, undefined);

    const tombstone = h.db.replicaDb
      .prepare('SELECT is_deleted, version, deleted_at FROM products WHERE id = ?')
      .get(record.id) as { is_deleted: number; version: number; deleted_at: string | null };
    assert.equal(tombstone.is_deleted, 1);
    assert.equal(tombstone.version, 2);
    assert.ok(tombstone.deleted_at);

    // Attempt to replay the older v1 INSERT under a synthetic event_id — tombstone must block resurrection
    const replay = h.worker.replayEventById(insertEvent.event_id, true);
    assert.equal(replay.outcome, 'SKIPPED_STALE');

    const stillDeleted = h.db.replicaDb
      .prepare('SELECT * FROM products WHERE id = ? AND is_deleted = 0')
      .get(record.id);
    assert.equal(stillDeleted, undefined);
  } finally {
    h.cleanup();
  }
});

test('TEST 4: DUPLICATE EVENT — replaying an already processed event causes zero duplicate effects', async () => {
  const h = createHarness();
  try {
    const { record, event } = h.mutations.insertProduct({
      id: 'prd_test_4',
      name: 'Storage Array',
      category: 'Storage',
      price: 500,
      quantity: 8,
    });
    await h.worker.pollOnce();

    const beforeCount = (
      h.db.replicaDb.prepare('SELECT COUNT(*) as cnt FROM processed_events').get() as { cnt: number }
    ).cnt;

    const replay = h.worker.replayEventById(event.event_id, false);
    assert.equal(replay.outcome, 'SKIPPED_DUPLICATE');

    const afterCount = (
      h.db.replicaDb.prepare('SELECT COUNT(*) as cnt FROM processed_events').get() as { cnt: number }
    ).cnt;
    assert.equal(afterCount, beforeCount);

    const rep = h.db.replicaDb
      .prepare('SELECT quantity, version FROM products WHERE id = ?')
      .get(record.id) as { quantity: number; version: number };
    assert.equal(rep.quantity, 8);
    assert.equal(rep.version, 1);
  } finally {
    h.cleanup();
  }
});

test('TEST 5: OLD EVENT REPLAY — stale older version never overwrites newer replica state', async () => {
  const h = createHarness();
  try {
    const { record } = h.mutations.insertProduct({
      id: 'prd_test_5',
      name: 'Compute Blade',
      category: 'Compute',
      price: 100,
      quantity: 5,
    });
    const { event: v2Event } = h.mutations.updateProduct(record.id, { price: 200 });
    h.mutations.updateProduct(record.id, { price: 350 });
    await h.worker.drainAllPending();

    // Replay v2 event under a new event_id while replica is at v3
    const replay = h.worker.replayEventById(v2Event.event_id, true);
    assert.equal(replay.outcome, 'SKIPPED_STALE');

    const rep = h.db.replicaDb
      .prepare('SELECT price, version FROM products WHERE id = ?')
      .get(record.id) as { price: number; version: number };
    assert.equal(rep.price, 350);
    assert.equal(rep.version, 3);
  } finally {
    h.cleanup();
  }
});

test('TEST 6: CRASH RECOVERY — crash after replica commit before checkpoint ack recovers cleanly', async () => {
  const h = createHarness();
  try {
    const initialCkpt = h.worker.getLatestCheckpoint()!.last_sequence_number;
    h.worker.armCrashBeforeAck();

    const { record, event } = h.mutations.insertProduct({
      id: 'prd_test_6',
      name: 'Crash Resilient Unit',
      category: 'Security',
      price: 420,
      quantity: 12,
    });

    await h.worker.pollOnce();

    // Replica has row & processed_events entry, but checkpoint has NOT advanced yet
    const afterCrashCkpt = h.worker.getLatestCheckpoint()!.last_sequence_number;
    assert.equal(afterCrashCkpt, initialCkpt);
    assert.equal(h.worker.getRuntimeState().health, 'Failed');

    const repBeforeResume = h.db.replicaDb
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(record.id);
    assert.ok(repBeforeResume);

    // Resume / restart worker: re-reads old seq, detects processed_events duplicate, advances checkpoint safely
    await h.worker.resume();
    await h.worker.drainAllPending();

    const recoveredCkpt = h.worker.getLatestCheckpoint()!.last_sequence_number;
    assert.equal(recoveredCkpt, event.sequence_number);
    assert.equal(h.worker.getRuntimeState().health, 'Healthy');
  } finally {
    h.cleanup();
  }
});

test('TEST 7: DISCONNECT AND RESUME — replica disconnect queues pending changes and catches up on reconnect', async () => {
  const h = createHarness();
  try {
    h.worker.simulateDisconnect('replica');
    assert.equal(h.worker.getRuntimeState().health, 'Disconnected');

    h.mutations.runControlledWorkload({ inserts: 10, updates: 5, deletes: 3, prefix: 'disc' });
    await h.worker.pollOnce();

    assert.equal(h.worker.getPendingCount(), 18);

    await h.worker.reconnectAndResume();
    assert.equal(h.worker.getPendingCount(), 0);
    assert.equal(h.worker.getRuntimeState().health, 'Healthy');

    const report = h.reconciliation.runReconciliation();
    assert.equal(report.overall_status, 'Consistent');
  } finally {
    h.cleanup();
  }
});

test('TEST 8: RECONCILIATION — verifies counts, keys, content, and SHA-256 checksums', async () => {
  const h = createHarness();
  try {
    h.mutations.runControlledWorkload({ inserts: 6, updates: 4, deletes: 2, prefix: 'rec' });
    await h.worker.drainAllPending();

    const report = h.reconciliation.runReconciliation();
    assert.equal(report.level_checked, 4);
    assert.equal(report.overall_status, 'Consistent');
    assert.equal(report.missing_records, 0);
    assert.equal(report.extra_records, 0);
    assert.equal(report.mismatched_records, 0);
    assert.equal(report.total_source_records, report.total_replica_records);
  } finally {
    h.cleanup();
  }
});

test('TEST 9: BENCHMARK — 1,000 controlled changes measured with zero key-level mismatches', async () => {
  const h = createHarness();
  try {
    const result = await h.benchmark.runControlledBenchmark(1000);
    assert.equal(result.total_changes, 1000);
    assert.equal(result.status, 'COMPLETED');
    assert.equal(result.key_mismatches, 0);
    assert.ok(result.duration_ms > 0);
    assert.ok(result.events_per_sec > 0);
  } finally {
    h.cleanup();
  }
});

test('TEST 10: SCHEMA COMPATIBILITY — unsupported schema version is quarantined without advancing past it', async () => {
  const h = createHarness();
  try {
    const ckptBefore = h.worker.getLatestCheckpoint()!.last_sequence_number;

    const { event: badEvent } = h.mutations.insertProduct(
      {
        id: 'prd_bad_schema',
        name: 'Future Schema Item',
        category: 'Compute',
        price: 99,
        quantity: 1,
      },
      '2.5.0-breaking'
    );

    // Also add a subsequent valid event to ensure worker does NOT advance past the quarantined event
    h.mutations.insertProduct({
      id: 'prd_after_bad',
      name: 'Valid Trailing Item',
      category: 'Compute',
      price: 55,
      quantity: 2,
    });

    await h.worker.pollOnce();

    const ckptAfter = h.worker.getLatestCheckpoint()!.last_sequence_number;
    assert.equal(ckptAfter, ckptBefore);
    assert.equal(h.worker.getRuntimeState().health, 'Failed');
    assert.equal(h.worker.getRuntimeState().quarantinedCount, 1);

    // Trailing item must not be applied before quarantine is resolved
    const trailingRep = h.db.replicaDb
      .prepare("SELECT * FROM products WHERE id = 'prd_after_bad'")
      .get();
    assert.equal(trailingRep, undefined);

    // Resolve by skipping quarantined event and verify stream resumes safely
    h.worker.resolveQuarantinedEvent(badEvent.event_id, 'skip');
    await h.worker.drainAllPending();

    const trailingAfter = h.db.replicaDb
      .prepare("SELECT * FROM products WHERE id = 'prd_after_bad' AND is_deleted = 0")
      .get();
    assert.ok(trailingAfter);
    assert.equal(h.worker.getRuntimeState().health, 'Healthy');
  } finally {
    h.cleanup();
  }
});
