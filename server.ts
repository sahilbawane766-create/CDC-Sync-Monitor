import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DualDatabaseManager } from './server/db/dualDb';
import { SourceMutationService } from './server/cdc/sourceMutations';
import { CdcReplicationWorker } from './server/cdc/worker';
import { ReconciliationEngine } from './server/cdc/reconciliation';
import { BenchmarkRunner } from './server/cdc/benchmark';
import { RbacService } from './server/auth/rbac';
import { createCdcRouter } from './server/api/router';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const sourcePath = process.env.SQLITE_SOURCE_PATH || path.join(__dirname, 'data', 'cdc_source.db');
  const replicaPath = process.env.SQLITE_REPLICA_PATH || path.join(__dirname, 'data', 'cdc_replica.db');

  const db = new DualDatabaseManager({ sourcePath, replicaPath });
  db.seedInitialDatasetIfEmpty();

  const mutations = new SourceMutationService(db.sourceDb);
  const worker = new CdcReplicationWorker(db.sourceDb, db.replicaDb);
  const reconciliation = new ReconciliationEngine(db.sourceDb, db.replicaDb);
  const benchmark = new BenchmarkRunner(db.sourceDb, db.replicaDb, mutations, worker, reconciliation);
  const rbac = new RbacService(db.replicaDb);

  // Start background CDC worker polling
  worker.start();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: worker.getRuntimeState().health });
  });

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

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`CDC Sync Monitor listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start CDC Sync Monitor server:', err);
  process.exit(1);
});
