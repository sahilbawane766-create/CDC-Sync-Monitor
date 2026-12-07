import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CdcTableName, ReconciliationMismatch, ReconciliationReport } from './types';

const TABLES: CdcTableName[] = ['products', 'customers', 'orders'];

function normalizeRecord(table: CdcTableName, row: Record<string, unknown>): Record<string, unknown> {
  if (table === 'products') {
    return {
      id: String(row.id),
      name: String(row.name),
      category: String(row.category),
      price: Number(Number(row.price).toFixed(2)),
      quantity: Math.trunc(Number(row.quantity)),
      version: Math.trunc(Number(row.version)),
    };
  }
  if (table === 'customers') {
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      tier: String(row.tier),
      version: Math.trunc(Number(row.version)),
    };
  }
  return {
    id: String(row.id),
    customer_id: String(row.customer_id),
    product_id: String(row.product_id),
    quantity: Math.trunc(Number(row.quantity)),
    total_amount: Number(Number(row.total_amount).toFixed(2)),
    status: String(row.status),
    version: Math.trunc(Number(row.version)),
  };
}

function computeChecksum(normalized: Record<string, unknown>): string {
  const orderedKeys = Object.keys(normalized).sort();
  const canonical: Record<string, unknown> = {};
  for (const k of orderedKeys) canonical[k] = normalized[k];
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 16);
}

export class ReconciliationEngine {
  constructor(
    private readonly sourceDb: DatabaseSync,
    private readonly replicaDb: DatabaseSync
  ) {}

  public runReconciliation(): ReconciliationReport {
    const reportId = `rec_${crypto.randomBytes(5).toString('hex')}`;
    const createdAt = new Date().toISOString();

    let totalSource = 0;
    let totalReplica = 0;
    let missing = 0;
    let extra = 0;
    let mismatched = 0;
    let matching = 0;

    const mismatches: ReconciliationMismatch[] = [];
    const tableSummary: ReconciliationReport['table_summary'] = [];

    for (const table of TABLES) {
      // Read-only query on source (active records only)
      const srcRows = this.sourceDb
        .prepare(`SELECT * FROM ${table} WHERE deleted_at IS NULL`)
        .all() as Array<Record<string, unknown>>;

      // Read active records on replica
      const repRows = this.replicaDb
        .prepare(`SELECT * FROM ${table} WHERE is_deleted = 0`)
        .all() as Array<Record<string, unknown>>;

      const srcMap = new Map<string, Record<string, unknown>>();
      for (const r of srcRows) srcMap.set(String(r.id), r);

      const repMap = new Map<string, Record<string, unknown>>();
      for (const r of repRows) repMap.set(String(r.id), r);

      let tMatching = 0;
      let tMissing = 0;
      let tExtra = 0;
      let tMismatched = 0;

      // Level 2, 3, 4: Keys, Content, and Checksums
      for (const [id, srcRaw] of srcMap.entries()) {
        const repRaw = repMap.get(id);
        const srcNorm = normalizeRecord(table, srcRaw);
        const srcSum = computeChecksum(srcNorm);

        if (!repRaw) {
          tMissing++;
          missing++;
          mismatches.push({
            table_name: table,
            record_id: id,
            issue_type: 'MISSING_IN_REPLICA',
            source_checksum: srcSum,
            replica_checksum: null,
            source_version: Number(srcRaw.version),
            replica_version: null,
            diff_fields: Object.keys(srcNorm),
          });
          continue;
        }

        const repNorm = normalizeRecord(table, repRaw);
        const repSum = computeChecksum(repNorm);

        const diffFields: string[] = [];
        for (const key of Object.keys(srcNorm)) {
          if (srcNorm[key] !== repNorm[key]) {
            diffFields.push(key);
          }
        }

        if (diffFields.length > 0) {
          tMismatched++;
          mismatched++;
          mismatches.push({
            table_name: table,
            record_id: id,
            issue_type: 'CONTENT_MISMATCH',
            source_checksum: srcSum,
            replica_checksum: repSum,
            source_version: Number(srcRaw.version),
            replica_version: Number(repRaw.version),
            diff_fields: diffFields,
          });
        } else if (srcSum !== repSum) {
          tMismatched++;
          mismatched++;
          mismatches.push({
            table_name: table,
            record_id: id,
            issue_type: 'CHECKSUM_MISMATCH',
            source_checksum: srcSum,
            replica_checksum: repSum,
            source_version: Number(srcRaw.version),
            replica_version: Number(repRaw.version),
            diff_fields: [],
          });
        } else {
          tMatching++;
          matching++;
        }
      }

      for (const [id, repRaw] of repMap.entries()) {
        if (!srcMap.has(id)) {
          tExtra++;
          extra++;
          const repNorm = normalizeRecord(table, repRaw);
          mismatches.push({
            table_name: table,
            record_id: id,
            issue_type: 'EXTRA_IN_REPLICA',
            source_checksum: null,
            replica_checksum: computeChecksum(repNorm),
            source_version: null,
            replica_version: Number(repRaw.version),
            diff_fields: Object.keys(repNorm),
          });
        }
      }

      totalSource += srcRows.length;
      totalReplica += repRows.length;

      tableSummary.push({
        table_name: table,
        source_count: srcRows.length,
        replica_count: repRows.length,
        matching: tMatching,
        missing: tMissing,
        extra: tExtra,
        mismatched: tMismatched,
      });
    }

    const overallStatus: ReconciliationReport['overall_status'] =
      missing === 0 && extra === 0 && mismatched === 0 && totalSource === totalReplica
        ? 'Consistent'
        : 'Drift Detected';

    const report: ReconciliationReport = {
      report_id: reportId,
      level_checked: 4,
      total_source_records: totalSource,
      total_replica_records: totalReplica,
      missing_records: missing,
      extra_records: extra,
      mismatched_records: mismatched,
      matching_records: matching,
      overall_status: overallStatus,
      mismatches,
      table_summary: tableSummary,
      created_at: createdAt,
    };

    // Persist report ONLY in replicaDb (never touch sourceDb)
    this.replicaDb
      .prepare(
        `INSERT INTO reconciliation_reports (
          report_id, level_checked, total_source_records, total_replica_records,
          missing_records, extra_records, mismatched_records, matching_records,
          overall_status, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        report.report_id,
        report.level_checked,
        report.total_source_records,
        report.total_replica_records,
        report.missing_records,
        report.extra_records,
        report.mismatched_records,
        report.matching_records,
        report.overall_status,
        JSON.stringify({ mismatches: report.mismatches, table_summary: report.table_summary }),
        report.created_at
      );

    this.replicaDb
      .prepare('INSERT INTO activity_log (event_type, title, detail, severity, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(
        'RECONCILIATION_COMPLETED',
        `Reconciliation ${overallStatus.toLowerCase()}`,
        `Checked ${totalSource} source vs ${totalReplica} replica records across 4 levels (${missing} missing, ${extra} extra, ${mismatched} mismatched).`,
        overallStatus === 'Consistent' ? 'success' : 'warning',
        createdAt
      );

    return report;
  }

  public listReports(limit = 20): ReconciliationReport[] {
    const rows = this.replicaDb
      .prepare('SELECT * FROM reconciliation_reports ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{
      report_id: string;
      level_checked: number;
      total_source_records: number;
      total_replica_records: number;
      missing_records: number;
      extra_records: number;
      mismatched_records: number;
      matching_records: number;
      overall_status: 'Consistent' | 'Drift Detected';
      details_json: string;
      created_at: string;
    }>;

    return rows.map((row) => {
      const details = JSON.parse(row.details_json) as {
        mismatches: ReconciliationMismatch[];
        table_summary: ReconciliationReport['table_summary'];
      };
      return {
        report_id: row.report_id,
        level_checked: row.level_checked,
        total_source_records: row.total_source_records,
        total_replica_records: row.total_replica_records,
        missing_records: row.missing_records,
        extra_records: row.extra_records,
        mismatched_records: row.mismatched_records,
        matching_records: row.matching_records,
        overall_status: row.overall_status,
        mismatches: details.mismatches || [],
        table_summary: details.table_summary || [],
        created_at: row.created_at,
      };
    });
  }

  public getReportById(reportId: string): ReconciliationReport | null {
    const row = this.replicaDb
      .prepare('SELECT * FROM reconciliation_reports WHERE report_id = ?')
      .get(reportId) as
      | {
          report_id: string;
          level_checked: number;
          total_source_records: number;
          total_replica_records: number;
          missing_records: number;
          extra_records: number;
          mismatched_records: number;
          matching_records: number;
          overall_status: 'Consistent' | 'Drift Detected';
          details_json: string;
          created_at: string;
        }
      | undefined;

    if (!row) return null;
    const details = JSON.parse(row.details_json) as {
      mismatches: ReconciliationMismatch[];
      table_summary: ReconciliationReport['table_summary'];
    };
    return {
      report_id: row.report_id,
      level_checked: row.level_checked,
      total_source_records: row.total_source_records,
      total_replica_records: row.total_replica_records,
      missing_records: row.missing_records,
      extra_records: row.extra_records,
      mismatched_records: row.mismatched_records,
      matching_records: row.matching_records,
      overall_status: row.overall_status,
      mismatches: details.mismatches || [],
      table_summary: details.table_summary || [],
      created_at: row.created_at,
    };
  }
}
