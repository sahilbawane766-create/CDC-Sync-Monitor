import React, { useEffect, useState } from 'react';
import { CheckCircle2, GitCompare, AlertTriangle } from 'lucide-react';
import { cdcApi, extractApiError } from '../services/api';
import type { ReconciliationReport } from '../types/cdc';
import { formatDateTime } from '../components/StatusIndicator';
import { RbacAlertBanner } from '../components/RbacAlertBanner';

export function ReconciliationPage() {
  const [reports, setReports] = useState<ReconciliationReport[]>([]);
  const [selectedReport, setSelectedReport] = useState<ReconciliationReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadReports = async () => {
    try {
      const list = await cdcApi.getReconciliationReports();
      setReports(list);
      if (!selectedReport && list.length > 0) {
        setSelectedReport(list[0]);
      }
    } catch {
      // ignore transient load error
    }
  };

  useEffect(() => {
    void loadReports();
  }, []);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const report = await cdcApi.runReconciliation();
      setSelectedReport(report);
      const list = await cdcApi.getReconciliationReports();
      setReports(list);
    } catch (err) {
      setError(extractApiError(err, 'Reconciliation run denied'));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Reconciliation Engine</h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            4-level read-only verification comparing counts, keys, field content, and SHA-256 checksums
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRun()}
          disabled={running}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] disabled:opacity-50 self-start sm:self-auto"
        >
          <GitCompare className="w-3.5 h-3.5" />
          {running ? 'Verifying...' : 'Run 4-Level Reconciliation'}
        </button>
      </div>

      <RbacAlertBanner message={error} onDismiss={() => setError(null)} />

      {/* 4 Verification Levels */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { level: 'Level 1', title: 'Count Comparison', desc: 'Active source vs replica row totals' },
          { level: 'Level 2', title: 'Primary Key Comparison', desc: 'Detects missing & extra keys' },
          { level: 'Level 3', title: 'Content Comparison', desc: 'Normalized business field diffing' },
          { level: 'Level 4', title: 'Checksum Comparison', desc: 'Deterministic SHA-256 canonical digest' },
        ].map((item) => (
          <div key={item.level} className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
            <div className="text-[11px] font-mono text-[#0284C7] dark:text-[#38BDF8]">{item.level}</div>
            <div className="mt-1 text-sm font-semibold">{item.title}</div>
            <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">{item.desc}</p>
          </div>
        ))}
      </section>

      {selectedReport ? (
        <>
          {/* Selected Report Summary */}
          <section className="p-5 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[#E2E8F0] dark:border-[#2A3140]">
              <div className="flex items-center gap-2.5">
                {selectedReport.overall_status === 'Consistent' ? (
                  <CheckCircle2 className="w-5 h-5 text-[#22C55E]" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-[#F59E0B]" />
                )}
                <div>
                  <div className="text-sm font-semibold">
                    Report {selectedReport.report_id} · {selectedReport.overall_status}
                  </div>
                  <div className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
                    Verified at {formatDateTime(selectedReport.created_at)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 sm:flex sm:items-center gap-4 text-xs font-mono tabular-nums">
                <div>Source: {selectedReport.total_source_records}</div>
                <div>Replica: {selectedReport.total_replica_records}</div>
                <div className="text-[#22C55E]">Matching: {selectedReport.matching_records}</div>
                <div className={selectedReport.missing_records > 0 ? 'text-[#EF4444]' : ''}>
                  Missing: {selectedReport.missing_records}
                </div>
                <div className={selectedReport.extra_records > 0 ? 'text-[#F59E0B]' : ''}>
                  Extra: {selectedReport.extra_records}
                </div>
                <div className={selectedReport.mismatched_records > 0 ? 'text-[#EF4444]' : ''}>
                  Mismatched: {selectedReport.mismatched_records}
                </div>
              </div>
            </div>

            {/* Table Summary */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                    <th className="py-2 pr-4 font-medium">Table</th>
                    <th className="py-2 pr-4 font-medium text-right">Source Count</th>
                    <th className="py-2 pr-4 font-medium text-right">Replica Count</th>
                    <th className="py-2 pr-4 font-medium text-right">Matching</th>
                    <th className="py-2 pr-4 font-medium text-right">Missing</th>
                    <th className="py-2 pr-4 font-medium text-right">Extra</th>
                    <th className="py-2 font-medium text-right">Mismatched</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                  {selectedReport.table_summary.map((ts) => (
                    <tr key={ts.table_name}>
                      <td className="py-2 pr-4 font-mono">{ts.table_name}</td>
                      <td className="py-2 pr-4 font-mono tabular-nums text-right">{ts.source_count}</td>
                      <td className="py-2 pr-4 font-mono tabular-nums text-right">{ts.replica_count}</td>
                      <td className="py-2 pr-4 font-mono tabular-nums text-right text-[#22C55E]">{ts.matching}</td>
                      <td className="py-2 pr-4 font-mono tabular-nums text-right">{ts.missing}</td>
                      <td className="py-2 pr-4 font-mono tabular-nums text-right">{ts.extra}</td>
                      <td className="py-2 font-mono tabular-nums text-right">{ts.mismatched}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mismatch Inspector */}
            {selectedReport.mismatches.length > 0 && (
              <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#2A3140]">
                <h3 className="text-xs font-semibold mb-2 text-[#DC2626] dark:text-[#EF4444]">
                  Mismatched / Drifted Records ({selectedReport.mismatches.length})
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                        <th className="py-2 pr-3 font-medium">Table · ID</th>
                        <th className="py-2 pr-3 font-medium">Issue</th>
                        <th className="py-2 pr-3 font-medium">Versions</th>
                        <th className="py-2 pr-3 font-medium">Diff Fields</th>
                        <th className="py-2 font-medium">Checksums</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                      {selectedReport.mismatches.map((m) => (
                        <tr key={`${m.table_name}-${m.record_id}`}>
                          <td className="py-2 pr-3 font-mono">
                            {m.table_name}.{m.record_id}
                          </td>
                          <td className="py-2 pr-3 font-mono text-[#F59E0B]">{m.issue_type}</td>
                          <td className="py-2 pr-3 font-mono">
                            src:v{m.source_version ?? '—'} / rep:v{m.replica_version ?? '—'}
                          </td>
                          <td className="py-2 pr-3 font-mono">{m.diff_fields.join(', ') || '—'}</td>
                          <td className="py-2 font-mono text-[11px]">
                            {m.source_checksum ?? '—'} vs {m.replica_checksum ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </>
      ) : (
        <div className="p-8 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] text-center space-y-3">
          <p className="text-sm font-medium">No reconciliation reports generated yet</p>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
            Run a 4-level reconciliation to compare source and replica records across all tables.
          </p>
          <button
            type="button"
            onClick={() => void handleRun()}
            className="px-4 py-2 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117]"
          >
            Run Initial Reconciliation
          </button>
        </div>
      )}

      {/* Historical Reports */}
      {reports.length > 0 && (
        <section className="rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#2A3140] text-sm font-semibold">
            Reconciliation Report History
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                  <th className="py-2.5 px-4 font-medium">Report ID</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Source</th>
                  <th className="py-2.5 px-4 font-medium text-right">Replica</th>
                  <th className="py-2.5 px-4 font-medium text-right">Drift</th>
                  <th className="py-2.5 px-4 font-medium text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                {reports.map((r) => (
                  <tr
                    key={r.report_id}
                    onClick={() => setSelectedReport(r)}
                    className={`cursor-pointer hover:bg-[#F8FAFC] dark:hover:bg-[#0F1117]/60 ${
                      selectedReport?.report_id === r.report_id ? 'bg-[#38BDF8]/10' : ''
                    }`}
                  >
                    <td className="py-2.5 px-4 font-mono">{r.report_id}</td>
                    <td className="py-2.5 px-4 font-medium">{r.overall_status}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{r.total_source_records}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{r.total_replica_records}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                      {r.missing_records + r.extra_records + r.mismatched_records}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#64748B] dark:text-[#94A3B8]">
                      {formatDateTime(r.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
