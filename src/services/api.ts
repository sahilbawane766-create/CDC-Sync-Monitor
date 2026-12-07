import axios from 'axios';
import type {
  ActivityEntry,
  AuthContextState,
  BenchmarkResult,
  CdcTableName,
  ChangeEventItem,
  CheckpointRecord,
  DashboardMetrics,
  DashboardOverview,
  QuarantinedEvent,
  RbacAuditEntry,
  RbacPermission,
  RbacRole,
  RbacUser,
  ReconciliationReport,
  ReplicationStatusResponse,
  SchemaRegistryEntry,
} from '../types/cdc';

let inMemoryAuthToken: string | null = null;

export const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL?.trim() || '/api').replace(/\/+$/, '');

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function extractApiError(err: unknown, fallback = 'Request failed'): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { error?: string } | undefined;
    if (data?.error) return data.error;
    if (err.response?.status === 401) return 'Authentication required. Sign in to perform this action.';
    if (err.response?.status === 403) return 'Access denied by RBAC policy.';
  }
  return err instanceof Error ? err.message : fallback;
}

const client = axios.create({
  baseURL: apiBaseUrl,
  timeout: 30000,
});

client.interceptors.request.use((config) => {
  if (inMemoryAuthToken) {
    config.headers = config.headers ?? {};
    config.headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  return config;
});

export const cdcApi = {
  rbac: {
    getSession: () =>
      client
        .get<{
          bootstrapRequired: boolean;
          auth: AuthContextState;
          roleMatrix: Record<RbacRole, RbacPermission[]>;
        }>('/rbac/session')
        .then((r) => r.data),
    bootstrap: (payload: { email: string; displayName: string; password: string }) =>
      client
        .post<{ user: RbacUser; token: string; permissions: RbacPermission[] }>('/rbac/bootstrap', payload)
        .then((r) => r.data),
    login: (payload: { email: string; password: string }) =>
      client
        .post<{ user: RbacUser; token: string; permissions: RbacPermission[] }>('/rbac/login', payload)
        .then((r) => r.data),
    logout: () => client.post('/rbac/logout').then((r) => r.data),
    listUsers: () => client.get<{ users: RbacUser[] }>('/rbac/users').then((r) => r.data.users),
    createUser: (payload: { email: string; displayName: string; role: RbacRole; password: string }) =>
      client.post<{ user: RbacUser }>('/rbac/users', payload).then((r) => r.data.user),
    updateUserRole: (id: string, role: RbacRole) =>
      client.patch<{ user: RbacUser }>(`/rbac/users/${encodeURIComponent(id)}/role`, { role }).then((r) => r.data.user),
    deleteUser: (id: string) =>
      client.delete(`/rbac/users/${encodeURIComponent(id)}`).then((r) => r.data),
    getAuditLog: (limit = 40) =>
      client.get<{ entries: RbacAuditEntry[] }>('/rbac/audit', { params: { limit } }).then((r) => r.data.entries),
  },

  getOverview: () => client.get<DashboardOverview>('/dashboard/overview').then((r) => r.data),
  getMetrics: () => client.get<DashboardMetrics>('/dashboard/metrics').then((r) => r.data),
  getActivity: (limit = 25) =>
    client.get<{ items: ActivityEntry[] }>('/dashboard/activity', { params: { limit } }).then((r) => r.data.items),

  getReplicationStatus: () => client.get<ReplicationStatusResponse>('/replication/status').then((r) => r.data),
  getReplicationMetrics: () => client.get('/replication/metrics').then((r) => r.data),
  pauseReplication: () => client.post('/replication/pause').then((r) => r.data),
  resumeReplication: () => client.post('/replication/resume').then((r) => r.data),

  getSourceRecords: (table: CdcTableName, limit = 50) =>
    client
      .get<{ table: CdcTableName; rows: Array<Record<string, unknown>> }>('/source/records', { params: { table, limit } })
      .then((r) => r.data.rows),
  getReplicaRecords: (table: CdcTableName, limit = 50, includeTombstones = false) =>
    client
      .get<{ table: CdcTableName; rows: Array<Record<string, unknown>> }>('/replica/records', {
        params: { table, limit, includeTombstones },
      })
      .then((r) => r.data.rows),

  insertProduct: (payload: { name: string; category: string; price: number; quantity: number }) =>
    client.post('/source/products', payload).then((r) => r.data),
  updateProduct: (id: string, payload: { name?: string; category?: string; price?: number; quantity?: number }) =>
    client.put(`/source/products/${encodeURIComponent(id)}`, payload).then((r) => r.data),
  deleteProduct: (id: string) => client.delete(`/source/products/${encodeURIComponent(id)}`).then((r) => r.data),

  getEvents: (params?: { operation?: string; table?: string; search?: string; limit?: number }) =>
    client.get<{ events: ChangeEventItem[] }>('/events', { params }).then((r) => r.data.events),
  getPendingEvents: () =>
    client.get<{ checkpointSequence: number; pendingCount: number; events: ChangeEventItem[] }>('/events/pending').then((r) => r.data),
  replayEvent: (eventId: string, syntheticNewEventId = false) =>
    client.post<{ outcome: string }>(`/events/${encodeURIComponent(eventId)}/replay`, { syntheticNewEventId }).then((r) => r.data),

  getCheckpointsSummary: () =>
    client
      .get<{
        current: CheckpointRecord | null;
        totalProcessed: number;
        failedEvents: number;
        pendingEvents: number;
        outcomeCounts: Array<{ status: string; count: number }>;
      }>('/checkpoints')
      .then((r) => r.data),
  getCheckpointsHistory: (limit = 40) =>
    client.get<{ history: CheckpointRecord[] }>('/checkpoints/history', { params: { limit } }).then((r) => r.data.history),

  runReconciliation: () => client.post<ReconciliationReport>('/reconciliation/run').then((r) => r.data),
  getReconciliationReports: () =>
    client.get<{ reports: ReconciliationReport[] }>('/reconciliation/reports').then((r) => r.data.reports),

  simulateDisconnect: (target: 'source' | 'replica' | 'both') =>
    client.post('/recovery/simulate-disconnect', { target }).then((r) => r.data),
  simulateFailure: (mode: 'immediate' | 'crash_before_ack') =>
    client.post('/recovery/simulate-failure', { mode }).then((r) => r.data),
  reconnectAndResume: () => client.post('/recovery/reconnect').then((r) => r.data),
  replayPending: () => client.post('/recovery/replay').then((r) => r.data),
  verifyRecovery: () =>
    client.post<{ state: ReplicationStatusResponse; reconciliation: ReconciliationReport }>('/recovery/verify').then((r) => r.data),
  runScenario1053: () => client.post('/recovery/scenario-10-5-3').then((r) => r.data),

  getSchemaStatus: () =>
    client
      .get<{
        sourceSchemaVersion: string;
        replicaSchemaVersion: string;
        compatibilityStatus: string;
        schemas: SchemaRegistryEntry[];
        quarantinedEvents: QuarantinedEvent[];
      }>('/schema/status')
      .then((r) => r.data),
  injectUnsupportedSchema: (schemaVersion = '2.5.0-breaking') =>
    client.post('/schema/inject-unsupported', { schemaVersion }).then((r) => r.data),
  resolveQuarantine: (eventId: string, action: 'skip' | 'approve_schema') =>
    client.post(`/schema/quarantine/${encodeURIComponent(eventId)}/resolve`, { action }).then((r) => r.data),

  runBenchmark: (totalChanges = 1000) =>
    client.post<BenchmarkResult>('/benchmark/run', { totalChanges }).then((r) => r.data),
  getBenchmarkResults: () =>
    client.get<{ results: BenchmarkResult[] }>('/benchmark/results').then((r) => r.data.results),

  getSettings: () =>
    client
      .get<{
        environment: string;
        driver: string;
        sourceDb: { name: string; mode: string; connected: boolean };
        replicaDb: { name: string; mode: string; connected: boolean };
        pollIntervalMs: number;
        batchSize: number;
      }>('/settings')
      .then((r) => r.data),
  updateSettings: (payload: { pollIntervalMs?: number; batchSize?: number; environment?: string }) =>
    client.post('/settings', payload).then((r) => r.data),
  resetBaseline: () => client.post('/settings/reset').then((r) => r.data),
};
