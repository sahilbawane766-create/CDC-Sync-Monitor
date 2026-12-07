export type ReplicationHealth =
  | 'Healthy'
  | 'Delayed'
  | 'Disconnected'
  | 'Recovering'
  | 'Failed';

export type CdcTableName = 'products' | 'customers' | 'orders';
export type CdcOperation = 'INSERT' | 'UPDATE' | 'DELETE';

export interface ProductRecord {
  id: string;
  name: string;
  category: string;
  price: number;
  quantity: number;
  version: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface CustomerRecord {
  id: string;
  name: string;
  email: string;
  tier: string;
  version: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface OrderRecord {
  id: string;
  customer_id: string;
  product_id: string;
  quantity: number;
  total_amount: number;
  status: string;
  version: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface ChangeEvent {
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
}

export interface ProcessedEventRecord {
  event_id: string;
  sequence_number: number;
  table_name: string;
  record_id: string;
  operation: string;
  record_version: number;
  schema_version: string;
  status: 'APPLIED' | 'SKIPPED_DUPLICATE' | 'SKIPPED_STALE' | 'QUARANTINED' | 'FAILED';
  latency_ms: number;
  processed_at: string;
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

export interface PipelineStageState {
  stage:
    | 'SOURCE_CHANGE'
    | 'EVENT_CREATED'
    | 'EVENT_FETCHED'
    | 'EVENT_VALIDATED'
    | 'REPLICA_UPDATED'
    | 'CHECKPOINT_COMMITTED';
  label: string;
  status: 'completed' | 'active' | 'pending' | 'blocked' | 'failed';
  timestamp: string | null;
  detail: string;
}

export interface ReconciliationMismatch {
  table_name: CdcTableName;
  record_id: string;
  issue_type: 'MISSING_IN_REPLICA' | 'EXTRA_IN_REPLICA' | 'CONTENT_MISMATCH' | 'CHECKSUM_MISMATCH';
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

export interface ActivityEntry {
  id: number;
  event_type: string;
  title: string;
  detail: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  created_at: string;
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
