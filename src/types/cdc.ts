export type ReplicationHealth =
  | 'Healthy'
  | 'Delayed'
  | 'Disconnected'
  | 'Recovering'
  | 'Failed';

export type CdcTableName = 'products' | 'customers' | 'orders';
export type CdcOperation = 'INSERT' | 'UPDATE' | 'DELETE';

export interface PipelineStageState {
  stage: string;
  label: string;
  status: 'completed' | 'active' | 'pending' | 'blocked' | 'failed';
  timestamp: string | null;
  detail: string;
}

export interface RecoveryTimelineEntry {
  timestamp: string;
  step: string;
  detail: string;
  status: 'info' | 'success' | 'warning' | 'error';
}

export interface DashboardOverview {
  replicationStatus: ReplicationHealth;
  sourceRecords: number;
  replicaRecords: number;
  pendingEvents: number;
  replicationLagMs: number;
  checkpointPosition: number;
  totalSourceEvents: number;
  totalProcessedEvents: number;
  quarantinedCount: number;
  lastSyncAt: string | null;
  sourceConnected: boolean;
  replicaConnected: boolean;
  paused: boolean;
  latestReconciliation: ReconciliationReport | null;
  tableComparison: Array<{
    table: CdcTableName;
    source: number;
    replica: number;
  }>;
}

export interface MetricSnapshot {
  id: number;
  recorded_at: string;
  lag_ms: number;
  events_per_min: number;
  pending_events: number;
  error_count: number;
  source_records: number;
  replica_records: number;
}

export interface DashboardMetrics {
  timeseries: MetricSnapshot[];
  operationDistribution: Array<{ operation: string; count: number }>;
  tableDistribution: Array<{ table_name: string; count: number }>;
  processingOutcomes: Array<{ status: string; count: number }>;
}

export interface ActivityEntry {
  id: number;
  event_type: string;
  title: string;
  detail: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  created_at: string;
}

export interface ReplicationStatusResponse {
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
  recoveryTimeline: RecoveryTimelineEntry[];
  latestSourceEvent: Record<string, unknown> | null;
  latestProcessedEvent: Record<string, unknown> | null;
  checkpoint: CheckpointRecord | null;
}

export interface ChangeEventItem {
  sequence_number: number;
  event_id: string;
  transaction_id: string;
  table_name: CdcTableName;
  record_id: string;
  operation: CdcOperation;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  record_version: number;
  schema_version: string;
  created_at: string;
  processing_status: string;
  latency_ms: number | null;
  processed_at: string | null;
  error_message: string | null;
}

export interface CheckpointRecord {
  id: number;
  checkpoint_name: string;
  last_sequence_number: number;
  last_event_id: string | null;
  last_processed_at: string;
  events_in_batch: number;
  status: string;
}

export interface ReconciliationMismatch {
  table_name: CdcTableName;
  record_id: string;
  issue_type: string;
  source_checksum: string | null;
  replica_checksum: string | null;
  source_version: number | null;
  replica_version: number | null;
  diff_fields: string[];
}

export interface ReconciliationReport {
  report_id: string;
  level_checked: number;
  total_source_records: number;
  total_replica_records: number;
  missing_records: number;
  extra_records: number;
  mismatched_records: number;
  matching_records: number;
  overall_status: 'Consistent' | 'Drift Detected';
  mismatches: ReconciliationMismatch[];
  table_summary: Array<{
    table_name: CdcTableName;
    source_count: number;
    replica_count: number;
    matching: number;
    missing: number;
    extra: number;
    mismatched: number;
  }>;
  created_at: string;
}

export interface SchemaRegistryEntry {
  version: string;
  status: string;
  description: string;
  compatible_with: string;
  applied_at: string;
}

export interface QuarantinedEvent {
  event_id: string;
  sequence_number: number;
  table_name: string;
  record_id: string;
  operation: string;
  schema_version: string;
  reason: string;
  payload_json: string;
  status: 'QUARANTINED' | 'RESOLVED';
  created_at: string;
}

export interface BenchmarkResult {
  id: string;
  total_changes: number;
  started_at: string;
  ended_at: string;
  duration_ms: number;
  events_per_sec: number;
  avg_latency_ms: number;
  max_latency_ms: number;
  catchup_time_ms: number;
  key_mismatches: number;
  status: 'COMPLETED' | 'FAILED';
}

export type RbacRole = 'Viewer' | 'Operator' | 'Admin';

export type RbacPermission =
  | 'telemetry:read'
  | 'replica:read'
  | 'replication:control'
  | 'recovery:operate'
  | 'reconciliation:run'
  | 'schema:resolve'
  | 'benchmark:run'
  | 'source:write'
  | 'settings:write'
  | 'rbac:manage';

export interface AuthContextState {
  authenticated: boolean;
  userId: string | null;
  email: string;
  displayName: string;
  role: RbacRole;
  permissions: RbacPermission[];
}

export interface RbacUser {
  id: string;
  email: string;
  display_name: string;
  role: RbacRole;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface RbacAuditEntry {
  id: number;
  actor_email: string;
  actor_role: string;
  action: string;
  resource: string;
  outcome: 'ALLOWED' | 'DENIED' | 'INFO';
  detail: string;
  created_at: string;
}

