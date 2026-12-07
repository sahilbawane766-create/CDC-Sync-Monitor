import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { DualDatabaseManager } from '../db/dualDb';
import { SourceMutationService } from '../cdc/sourceMutations';
import { CdcReplicationWorker } from '../cdc/worker';
import { ReconciliationEngine } from '../cdc/reconciliation';
import { BenchmarkRunner } from '../cdc/benchmark';
import { RbacService } from './rbac';
import { createCdcRouter } from '../api/router';

async function createRbacTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdc-rbac-test-'));
  const db = new DualDatabaseManager({
    sourcePath: path.join(tmpDir, 'cdc_source.db'),
    replicaPath: path.join(tmpDir, 'cdc_replica.db'),
  });
  db.seedInitialDatasetIfEmpty();
  const mutations = new SourceMutationService(db.sourceDb);
  const worker = new CdcReplicationWorker(db.sourceDb, db.replicaDb);
  const reconciliation = new ReconciliationEngine(db.sourceDb, db.replicaDb);
  const benchmark = new BenchmarkRunner(db.sourceDb, db.replicaDb, mutations, worker, reconciliation);
  const rbac = new RbacService(db.replicaDb);

  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createCdcRouter({
      db,
      mutations,
      worker,
      reconciliation,
      benchmark,
      rbac,
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}/api`;

  async function request(method: string, route: string, body?: unknown, token?: string) {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    return { status: res.status, data: json };
  }

  return {
    baseUrl,
    request,
    async cleanup() {
      worker.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('RBAC: enforces guest 401, first-run bootstrap lock, Viewer 403, Operator permissions, and Admin management', async () => {
  const srv = await createRbacTestServer();
  try {
    // 1. Guest session starts as read-only Viewer with bootstrapRequired = true
    const initSession = await srv.request('GET', '/rbac/session');
    assert.equal(initSession.status, 200);
    assert.equal(initSession.data.bootstrapRequired, true);
    assert.equal(initSession.data.auth.authenticated, false);
    assert.equal(initSession.data.auth.role, 'Viewer');

    // Guest can read telemetry and replica records
    assert.equal((await srv.request('GET', '/dashboard/overview')).status, 200);
    assert.equal((await srv.request('GET', '/replica/records?table=products')).status, 200);
    assert.equal((await srv.request('GET', '/events')).status, 200);

    // Guest receives 401 AUTH_REQUIRED on protected mutations
    const guestPause = await srv.request('POST', '/replication/pause');
    assert.equal(guestPause.status, 401);
    assert.equal(guestPause.data.code, 'AUTH_REQUIRED');

    const guestInsert = await srv.request('POST', '/source/products', {
      name: 'Blocked Node',
      category: 'Compute',
      price: 100,
      quantity: 5,
    });
    assert.equal(guestInsert.status, 401);

    const guestReset = await srv.request('POST', '/settings/reset');
    assert.equal(guestReset.status, 401);

    // 2. Bootstrap initial Admin account
    const bootRes = await srv.request('POST', '/rbac/bootstrap', {
      email: 'admin@cdc.local',
      displayName: 'Lead Admin',
      password: 'AdminPassword!123',
    });
    assert.equal(bootRes.status, 201);
    assert.equal(bootRes.data.user.role, 'Admin');
    const adminToken = bootRes.data.token as string;
    assert.ok(adminToken.includes('.'));

    // Second bootstrap attempt is locked (409 Conflict)
    const secondBoot = await srv.request('POST', '/rbac/bootstrap', {
      email: 'rogue@cdc.local',
      displayName: 'Rogue',
      password: 'RoguePassword!123',
    });
    assert.equal(secondBoot.status, 409);

    // 3. Invalid login fails with 401, valid login succeeds
    const badLogin = await srv.request('POST', '/rbac/login', {
      email: 'admin@cdc.local',
      password: 'WrongPassword',
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await srv.request('POST', '/rbac/login', {
      email: 'admin@cdc.local',
      password: 'AdminPassword!123',
    });
    assert.equal(goodLogin.status, 200);
    assert.equal(goodLogin.data.user.email, 'admin@cdc.local');

    // 4. Admin creates an Operator and a Viewer account
    const createOp = await srv.request(
      'POST',
      '/rbac/users',
      {
        email: 'operator@cdc.local',
        displayName: 'SRE Operator',
        role: 'Operator',
        password: 'OperatorPass!123',
      },
      adminToken
    );
    assert.equal(createOp.status, 201);
    assert.equal(createOp.data.user.role, 'Operator');
    const operatorId = createOp.data.user.id as string;

    const createViewer = await srv.request(
      'POST',
      '/rbac/users',
      {
        email: 'viewer@cdc.local',
        displayName: 'Read-Only Auditor',
        role: 'Viewer',
        password: 'ViewerPass!123',
      },
      adminToken
    );
    assert.equal(createViewer.status, 201);
    const viewerId = createViewer.data.user.id as string;

    // 5. Sign in as Viewer -> 403 RBAC_FORBIDDEN on Operator/Admin endpoints
    const viewerLogin = await srv.request('POST', '/rbac/login', {
      email: 'viewer@cdc.local',
      password: 'ViewerPass!123',
    });
    assert.equal(viewerLogin.status, 200);
    const viewerToken = viewerLogin.data.token as string;

    const viewerPause = await srv.request('POST', '/replication/pause', undefined, viewerToken);
    assert.equal(viewerPause.status, 403);
    assert.equal(viewerPause.data.code, 'RBAC_FORBIDDEN');

    const viewerRecon = await srv.request('POST', '/reconciliation/run', undefined, viewerToken);
    assert.equal(viewerRecon.status, 403);

    const viewerInsert = await srv.request(
      'POST',
      '/source/products',
      { name: 'X', category: 'Compute', price: 10, quantity: 1 },
      viewerToken
    );
    assert.equal(viewerInsert.status, 403);

    const viewerUsers = await srv.request('GET', '/rbac/users', undefined, viewerToken);
    assert.equal(viewerUsers.status, 403);

    // 6. Sign in as Operator -> allowed on operational endpoints, 403 on Admin endpoints
    const opLogin = await srv.request('POST', '/rbac/login', {
      email: 'operator@cdc.local',
      password: 'OperatorPass!123',
    });
    assert.equal(opLogin.status, 200);
    const opToken = opLogin.data.token as string;

    assert.equal((await srv.request('POST', '/replication/pause', undefined, opToken)).status, 200);
    assert.equal((await srv.request('POST', '/replication/resume', undefined, opToken)).status, 200);
    assert.equal((await srv.request('POST', '/reconciliation/run', undefined, opToken)).status, 200);
    assert.equal((await srv.request('POST', '/recovery/verify', undefined, opToken)).status, 200);
    assert.equal((await srv.request('POST', '/benchmark/run', { totalChanges: 50 }, opToken)).status, 200);

    const opInsert = await srv.request(
      'POST',
      '/source/products',
      { name: 'OpBlocked', category: 'Compute', price: 50, quantity: 2 },
      opToken
    );
    assert.equal(opInsert.status, 403);
    assert.equal(opInsert.data.code, 'RBAC_FORBIDDEN');

    assert.equal((await srv.request('POST', '/settings', { batchSize: 25 }, opToken)).status, 403);
    assert.equal((await srv.request('POST', '/settings/reset', undefined, opToken)).status, 403);
    assert.equal((await srv.request('GET', '/rbac/users', undefined, opToken)).status, 403);

    // 7. Admin succeeds on source writes, role promotion/demotion, user deletion, and audit log
    const adminInsert = await srv.request(
      'POST',
      '/source/products',
      { name: 'Admin Approved Node', category: 'Compute', price: 299, quantity: 8 },
      adminToken
    );
    assert.equal(adminInsert.status, 201);

    const roleUpdate = await srv.request(
      'PATCH',
      `/rbac/users/${viewerId}/role`,
      { role: 'Operator' },
      adminToken
    );
    assert.equal(roleUpdate.status, 200);
    assert.equal(roleUpdate.data.user.role, 'Operator');

    // Promoted user can now pause/resume replication
    assert.equal((await srv.request('POST', '/replication/pause', undefined, viewerToken)).status, 200);
    assert.equal((await srv.request('POST', '/replication/resume', undefined, viewerToken)).status, 200);

    // Admin deletes operator user
    assert.equal((await srv.request('DELETE', `/rbac/users/${operatorId}`, undefined, adminToken)).status, 200);

    // Deleted operator's existing token immediately falls back to unauthenticated Viewer (401)
    const deletedOpAttempt = await srv.request('POST', '/replication/pause', undefined, opToken);
    assert.equal(deletedOpAttempt.status, 401);

    // Audit log captured DENIED and ALLOWED events
    const auditRes = await srv.request('GET', '/rbac/audit?limit=40', undefined, adminToken);
    assert.equal(auditRes.status, 200);
    const deniedEntries = (auditRes.data.entries as Array<{ outcome: string }>).filter((e) => e.outcome === 'DENIED');
    assert.ok(deniedEntries.length >= 4);
  } finally {
    await srv.cleanup();
  }
});
