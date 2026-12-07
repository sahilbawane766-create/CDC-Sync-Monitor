import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cdcApi } from '../services/api';
import type { CheckpointRecord } from '../types/cdc';
import { formatDateTime } from '../components/StatusIndicator';

export function CheckpointsPage() {
  const [summary, setSummary] = useState<{
    current: CheckpointRecord | null;
    totalProcessed: number;
    failedEvents: number;
    pendingEvents: number;
    outcomeCounts: Array<{ status: string; count: number }>;
  } | null>(null);
  const [history, setHistory] = useState<CheckpointRecord[]>([]);

  const loadData = async () => {
    const [sum, hist] = await Promise.all([cdcApi.getCheckpointsSummary(), cdcApi.getCheckpointsHistory(50)]);
    setSummary(sum);
    setHistory(hist);
  };

  useEffect(() => {
    void loadData();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Checkpoint Management</h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Persistent sequence checkpoints committed atomically in <span className="font-mono">cdc_replica.replication_checkpoints</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] bg-[#FFFFFF] dark:bg-[#1B202B]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Current Checkpoint</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0284C7] dark:text-[#38BDF8]">
            #{summary?.current?.last_sequence_number ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
            {summary?.current?.checkpoint_name ?? 'primary_cdc_stream'}
          </div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Last Processed Event</div>
          <div className="mt-1.5 text-xs font-mono truncate text-[#0F172A] dark:text-[#F8FAFC]">
            {summary?.current?.last_event_id ?? '—'}
          </div>
          <div className="mt-2 text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
            {formatDateTime(summary?.current?.last_processed_at)}
          </div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Total Processed Events</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums">
            {summary?.totalProcessed ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Recorded in processed_events</div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Pending Events</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#D97706] dark:text-[#F59E0B]">
            {summary?.pendingEvents ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Ahead of checkpoint</div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Quarantined / Failed</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#DC2626] dark:text-[#EF4444]">
            {summary?.failedEvents ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Blocking head advancement</div>
        </div>
      </section>

      {/* Checkpoint History Table */}
      <section className="rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#2A3140] flex items-center justify-between">
          <h2 className="text-sm font-semibold">Checkpoint History</h2>
          <div className="flex items-center gap-3 text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
            {(summary?.outcomeCounts ?? []).map((o) => (
              <span key={o.status}>
                {o.status}: {o.count}
              </span>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                <th className="py-2.5 px-4 font-medium">Checkpoint ID</th>
                <th className="py-2.5 px-4 font-medium">Stream</th>
                <th className="py-2.5 px-4 font-medium">Sequence</th>
                <th className="py-2.5 px-4 font-medium">Last Event ID</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium text-right">Committed At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
              {history.map((row) => (
                <tr key={row.id}>
                  <td className="py-2.5 px-4 font-mono tabular-nums">#{row.id}</td>
                  <td className="py-2.5 px-4 font-mono">{row.checkpoint_name}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                    seq #{row.last_sequence_number}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[#64748B] dark:text-[#94A3B8]">
                    {row.last_event_id ?? '—'}
                  </td>
                  <td className="py-2.5 px-4 font-mono">{row.status}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#64748B] dark:text-[#94A3B8]">
                    {formatDateTime(row.last_processed_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
